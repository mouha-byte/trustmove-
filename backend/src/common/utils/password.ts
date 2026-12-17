import { randomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { argon2id, argon2Verify } from 'hash-wasm';

export interface PasswordHashOptions {
  /** KiB of memory (maps to argon2 `m=`) */
  memoryCost: number;
  /** Iterations (maps to argon2 `t=`) */
  timeCost: number;
  /** Parallelism (maps to argon2 `p=`) */
  parallelism: number;
}

/**
 * Hash a password with argon2id, returning the standard PHC encoded string
 * (`$argon2id$v=19$m=...,t=...,p=...$salt$hash`) — identical format to the
 * `argon2` npm package, so existing password_hash values remain verifiable.
 *
 * Uses hash-wasm (WebAssembly) instead of the native `argon2` binding, which
 * is blocked by Windows Application Control / Smart App Control policies.
 *
 * The WASM computation is CPU-bound (~1s at m=65536,t=3,p=4). It runs inside
 * a small worker_threads pool so it does not block the HTTP event loop;
 * any worker failure falls back to inline execution so correctness never
 * depends on the pool being healthy.
 */

// ---------------------------------------------------------------------------
// argon2 worker pool
// ---------------------------------------------------------------------------

interface WorkerJob {
  op: 'hash' | 'verify';
  password: string;
  hash?: string;
  salt?: Uint8Array;
  memoryCost?: number;
  timeCost?: number;
  parallelism?: number;
  hashLength?: number;
}

interface PendingOp {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  dead: boolean;
  pending: Map<number, PendingOp>;
}

interface QueuedOp {
  job: WorkerJob;
  resolve: (value: unknown) => void;
  /** Rejects the worker attempt; the wrapper runs the inline fallback. */
  reject: (error: Error) => void;
}

function poolSize(): number {
  const raw = Number.parseInt(process.env.ARGON2_WORKER_POOL ?? '', 10);
  if (!Number.isFinite(raw) || raw < 1) return 2;
  return Math.min(raw, 8);
}

const OP_TIMEOUT_MS = 20_000;
const MAX_INFRA_FAILURES = 3;
const MAX_POOL = poolSize();

let slots: WorkerSlot[] = [];
const queue: QueuedOp[] = [];
let infraFailures = 0;
let poolDisabled = false;
let nextJobId = 1;

function noteInfraFailure(): void {
  infraFailures += 1;
  if (infraFailures >= MAX_INFRA_FAILURES && !poolDisabled) {
    poolDisabled = true;
    // Drain everything: queued and in-flight ops reject and their callers
    // fall back to inline execution.
    for (const slot of [...slots]) failSlot(slot, new Error('argon2 pool disabled'));
    while (queue.length) {
      queue.shift()!.reject(new Error('argon2 pool disabled'));
    }
  }
}

function failSlot(slot: WorkerSlot, error: Error): void {
  if (slot.dead) return;
  slot.dead = true;
  slots = slots.filter((s) => s !== slot);
  for (const pending of slot.pending.values()) {
    clearTimeout(pending.timer);
    pending.reject(error);
  }
  slot.pending.clear();
  void slot.worker.terminate().catch(() => undefined);
  noteInfraFailure();
}

function retireSlot(slot: WorkerSlot): void {
  if (slot.dead) return;
  slot.dead = true;
  slots = slots.filter((s) => s !== slot);
  void slot.worker.terminate().catch(() => undefined);
}

function spawnSlot(): WorkerSlot | null {
  if (poolDisabled || slots.length >= MAX_POOL) return null;
  try {
    const worker = new Worker(new URL('./argon2.worker.js', import.meta.url));
    // Idle workers must not keep the process alive during shutdown.
    worker.unref();
    const slot: WorkerSlot = { worker, busy: false, dead: false, pending: new Map() };
    worker.on('message', (msg: { id: number; ok: boolean; result?: unknown; error?: string }) => {
      const pending = slot.pending.get(msg.id);
      if (!pending) return;
      slot.pending.delete(msg.id);
      clearTimeout(pending.timer);
      slot.busy = false;
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        pending.reject(new Error(msg.error ?? 'argon2 worker error'));
      }
      pump();
    });
    worker.on('error', () => failSlot(slot, new Error('argon2 worker error')));
    worker.on('exit', (code) => {
      if (code !== 0 || slot.pending.size > 0) {
        failSlot(slot, new Error(`argon2 worker exited (${code})`));
      } else {
        retireSlot(slot);
      }
    });
    slots.push(slot);
    return slot;
  } catch {
    noteInfraFailure();
    return null;
  }
}

function dispatch(slot: WorkerSlot, item: QueuedOp): void {
  const id = nextJobId++;
  const timer = setTimeout(() => {
    failSlot(slot, new Error('argon2 worker timeout'));
  }, OP_TIMEOUT_MS);
  slot.pending.set(id, {
    resolve: item.resolve,
    reject: item.reject,
    timer,
  });
  slot.busy = true;
  try {
    slot.worker.postMessage({ ...item.job, id });
  } catch (error) {
    failSlot(slot, error instanceof Error ? error : new Error(String(error)));
  }
}

function pump(): void {
  while (queue.length > 0) {
    const slot = slots.find((s) => !s.busy && !s.dead) ?? spawnSlot();
    if (!slot) {
      if (poolDisabled) {
        while (queue.length) queue.shift()!.reject(new Error('argon2 pool disabled'));
      }
      return;
    }
    const item = queue.shift()!;
    dispatch(slot, item);
  }
}

interface PoolOp<T> {
  job: WorkerJob;
  inline: () => Promise<T>;
}

function runOnPool<T>(op: PoolOp<T>): Promise<T> {
  if (poolDisabled) return op.inline();
  return new Promise<T>((resolve, reject) => {
    const item: QueuedOp = {
      job: op.job,
      resolve: (value) => resolve(value as T),
      reject: (error) => {
        // Any worker-side failure (spawn, crash, timeout, bad result) falls
        // back to inline WASM execution: correctness never depends on the
        // pool. The inline path uses the exact same parameters.
        void error;
        op.inline().then(resolve, reject);
      },
    };
    queue.push(item);
    pump();
  });
}

function inlineHash(
  password: string,
  opts: PasswordHashOptions,
  salt: Uint8Array,
): Promise<string> {
  return argon2id({
    password,
    salt,
    memorySize: opts.memoryCost,
    iterations: opts.timeCost,
    parallelism: opts.parallelism,
    hashLength: 32,
    outputType: 'encoded',
  });
}

// ---------------------------------------------------------------------------
// public API (unchanged signatures)
// ---------------------------------------------------------------------------

export async function hashPassword(
  password: string,
  opts: PasswordHashOptions,
): Promise<string> {
  const salt = randomBytes(16);
  return runOnPool<string>({
    job: {
      op: 'hash',
      password,
      salt,
      memoryCost: opts.memoryCost,
      timeCost: opts.timeCost,
      parallelism: opts.parallelism,
      hashLength: 32,
    },
    inline: () => inlineHash(password, opts, salt),
  });
}

/** Verify a password against a PHC-encoded argon2 hash. Never throws. */
export async function verifyPassword(
  encodedHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await runOnPool<boolean>({
      job: { op: 'verify', password, hash: encodedHash },
      inline: () => argon2Verify({ password, hash: encodedHash }),
    });
  } catch {
    return false;
  }
}
