import { parentPort } from 'node:worker_threads';
import { argon2id, argon2Verify } from 'hash-wasm';

/**
 * Dedicated worker for argon2id hashing/verification.
 *
 * hash-wasm runs WASM on the calling thread; executing it inside a worker
 * keeps the ~1s of CPU-bound work off the HTTP server's event loop so
 * concurrent requests are not stalled during login/registration.
 *
 * Protocol: main thread posts { id, op, ...params }; the worker replies
 * { id, ok, result | error }. One message is processed at a time per
 * worker — the pool guarantees that by never posting a second job until
 * the first reply arrives.
 */

interface HashJob {
  id: number;
  op: 'hash';
  password: string;
  salt: Uint8Array;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
  hashLength: number;
}

interface VerifyJob {
  id: number;
  op: 'verify';
  password: string;
  hash: string;
}

type Job = HashJob | VerifyJob;

parentPort?.on('message', (job: Job) => {
  void (async () => {
    try {
      const result =
        job.op === 'hash'
          ? await argon2id({
              password: job.password,
              salt: job.salt,
              memorySize: job.memoryCost,
              iterations: job.timeCost,
              parallelism: job.parallelism,
              hashLength: job.hashLength,
              outputType: 'encoded',
            })
          : await argon2Verify({ password: job.password, hash: job.hash });
      parentPort!.postMessage({ id: job.id, ok: true, result });
    } catch (error) {
      parentPort!.postMessage({
        id: job.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
});
