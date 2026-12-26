// Fausse base Supabase en mémoire, pour les tests seulement.
// Elle suit la structure réelle (schema.json) : une table ou une colonne
// inconnue, un champ obligatoire absent ou un lien vers une ligne inexistante
// est refusé et noté dans `problems`.
// Non reproduit : les contraintes CHECK, les triggers et les règles RLS.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8'));
const UNIQUE = {
  users: [['email']], requests: [['reference_number']], payments: [['reference_number']],
  execution_files: [['reference_number'], ['request_id']], provider_profiles: [['user_id']],
  app_settings: [['key']], role_permissions: [['role', 'permission_code']],
};
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'columns', 'on_conflict']);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

class PgError extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }); }
}

/** Découpe sur les virgules qui ne sont pas entre parenthèses ou guillemets. */
function split(text) {
  const out = []; let depth = 0, quoted = false, cur = '';
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (ch === ',' && !depth && !quoted) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function startFakeSupabase() {
  const db = Object.fromEntries(Object.keys(schema).map((t) => [t, []]));
  const files = new Map();
  const problems = [];

  const columns = (table) => {
    if (!schema[table]) throw new PgError(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`);
    return schema[table];
  };
  const column = (table, name) => {
    const c = columns(table)[name];
    if (!c) throw new PgError(400, '42703', `column ${table}.${name} does not exist`);
    return c;
  };
  const checkType = (table, name, value) => {
    const { type } = column(table, name);
    if (value === null || value === undefined) return;
    if (type === 'uuid' && !UUID.test(value)) throw new PgError(400, '22P02', `invalid input syntax for type uuid: "${value}"`);
    if (/^int(32|64)$/.test(type) && !/^-?\d+$/.test(String(value)))
      throw new PgError(400, '22P02', `invalid input syntax for type integer: "${value}"`);
  };

  const compare = (table, name, op, arg) => {
    const { type } = column(table, name);
    const number = /^int|numeric|double|real/.test(type), date = /timestamp|date/.test(type);
    const norm = (v) => (v == null ? v : number ? Number(v) : date ? Date.parse(v) : String(v));
    if (op === 'eq' || op === 'neq') checkType(table, name, arg);
    const list = op === 'in' ? split(arg.slice(1, -1)).map((x) => x.replace(/^"|"$/g, '')) : null;
    list?.forEach((x) => checkType(table, name, x));
    return (row) => {
      const v = row[name] ?? null;
      if (op === 'is') return arg === 'null' ? v === null : String(v) === arg;
      if (v === null) return false;
      const a = norm(v);
      switch (op) {
        case 'eq': return a === norm(arg);
        case 'neq': return a !== norm(arg);
        case 'gt': return a > norm(arg);
        case 'gte': return a >= norm(arg);
        case 'lt': return a < norm(arg);
        case 'lte': return a <= norm(arg);
        case 'in': return list.some((x) => norm(x) === a);
        case 'like': case 'ilike': {
          const re = arg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%|\\\*/g, '.*').replace(/_/g, '.');
          return new RegExp(`^${re}$`, op === 'ilike' ? 'is' : 's').test(String(v));
        }
        default: throw new PgError(400, 'PGRST100', `opérateur non géré par la fausse base : ${op}`);
      }
    };
  };
  const condition = (table, name, raw) => {
    const negative = raw.startsWith('not.');
    const text = negative ? raw.slice(4) : raw;
    const dot = text.indexOf('.');
    const test = compare(table, name, text.slice(0, dot), text.slice(dot + 1));
    return negative ? (row) => !test(row) : test;
  };
  const filters = (table, params) => {
    const tests = [];
    for (const [key, raw] of params) {
      if (key === 'or') {
        const any = split(raw.slice(1, -1)).map((part) => {
          const dot = part.indexOf('.');
          return condition(table, part.slice(0, dot), part.slice(dot + 1));
        });
        tests.push((row) => any.some((t) => t(row)));
      } else if (!RESERVED.has(key)) tests.push(condition(table, key, raw));
    }
    return (row) => tests.every((t) => t(row));
  };

  /** Applique `select`, y compris les tables liées : autre_table!lien(colonnes). */
  const project = (table, rows, select) => {
    const cols = columns(table);
    const parts = split(select || '*').map((part) => {
      const m = part.match(/^(?:(\w+):)?(\w+)(?:!(\w+))*\s*\((.*)\)$/s);
      if (!m) {
        const [alias, name] = part.includes(':') ? part.split(':') : [part, part];
        if (name !== '*') column(table, name);
        return (row, out) => {
          if (name === '*') for (const c of Object.keys(cols)) out[c] = row[c] ?? null;
          else out[alias] = row[name] ?? null;
        };
      }
      const [, alias, other, , inner] = m;
      const up = Object.entries(cols).find(([, c]) => c.fk?.startsWith(`${other}.`));
      if (up) return (row, out) => {
        const hit = db[other].find((x) => x[up[1].fk.split('.')[1]] === row[up[0]]);
        out[alias ?? other] = hit ? project(other, [hit], inner)[0] : null;
      };
      const down = Object.entries(columns(other)).find(([, c]) => c.fk?.startsWith(`${table}.`));
      if (!down) throw new PgError(400, 'PGRST200', `Could not find a relationship between '${table}' and '${other}'`);
      const single = UNIQUE[other]?.some((u) => u.length === 1 && u[0] === down[0]);
      return (row, out) => {
        const hits = project(other, db[other].filter((x) => x[down[0]] === row[down[1].fk.split('.')[1]]), inner);
        out[alias ?? other] = single ? hits[0] ?? null : hits;
      };
    });
    return rows.map((row) => { const out = {}; parts.forEach((p) => p(row, out)); return out; });
  };

  const defaultValue = (table, name, c) => {
    if (c.default !== undefined) {
      if (typeof c.default !== 'string') return c.default;
      const d = c.default.match(/^'(.*)'::/)?.[1] ?? c.default;
      if (/uuid/.test(d)) return randomUUID();
      if (/interval/.test(d)) return new Date(Date.now() + 24 * 3600e3).toISOString();
      if (/now\(\)|CURRENT_TIMESTAMP/i.test(d)) return new Date().toISOString();
      if (/CURRENT_DATE/i.test(d)) return new Date().toISOString().slice(0, 10);
      if (!/^nextval/.test(d)) return /json/.test(c.type) ? JSON.parse(d) : d;
    }
    // Compteur automatique : invisible dans la structure lue, donc simulé.
    if (c.pk && /^int/.test(c.type)) return Math.max(0, ...db[table].map((r) => Number(r[name]) || 0)) + 1;
    // La structure lue ne montre pas les valeurs par défaut JSON et listes.
    if (c.required && c.type === 'jsonb') return {};
    if (c.required && c.type.endsWith('[]')) return [];
    return undefined;
  };
  const checkRow = (table, row, self) => {
    for (const [name, c] of Object.entries(columns(table))) {
      if (c.required && row[name] == null)
        throw new PgError(400, '23502', `null value in column "${name}" of relation "${table}" violates not-null constraint`);
      if (c.fk && row[name] != null) {
        const [t, k] = c.fk.split('.');
        if (!db[t].some((x) => String(x[k]) === String(row[name])))
          throw new PgError(409, '23503', `insert or update on table "${table}" violates foreign key constraint on "${name}"`);
      }
    }
    const pk = Object.entries(schema[table]).filter(([, c]) => c.pk).map(([n]) => n);
    for (const key of [pk, ...(UNIQUE[table] ?? [])])
      if (key.length && db[table].some((x) => x !== self && key.every((k) => String(x[k]) === String(row[k]))))
        throw new PgError(409, '23505', `duplicate key value violates unique constraint "${table}_${key.join('_')}_key"`);
  };
  const insert = (table, data) => {
    const row = {};
    for (const [k, v] of Object.entries(data)) { checkType(table, k, v); row[k] = v; }
    for (const [name, c] of Object.entries(columns(table)))
      if (row[name] === undefined) row[name] = defaultValue(table, name, c) ?? null;
    checkRow(table, row);
    db[table].push(row);
    return row;
  };
  const update = (table, row, data) => {
    for (const [k, v] of Object.entries(data)) checkType(table, k, v);
    checkRow(table, { ...row, ...data }, row);
    return Object.assign(row, data);
  };

  // Fonctions SQL appelées par le backend, en version simplifiée.
  const rpc = {
    delete_user_account({ p_user_id: id }) {
      const user = db.users.find((u) => u.id === id);
      if (!user) throw new PgError(400, 'P0001', 'user_not_found');
      if (user.deleted_at) throw new PgError(400, 'P0001', 'already_deleted');
      Object.assign(user, { deleted_at: new Date().toISOString(), status: 'DISABLED', email: `deleted+${id}@example.invalid` });
      return { provider_profile_id: null, deleted_request_ids: [] };
    },
    sync_provider_professional_locations({ p_provider_profile_id: id, p_location_ids: ids = [] }) {
      db.professional_locations = db.professional_locations.filter((l) => l.provider_profile_id !== id);
      ids.forEach((l, i) => insert('professional_locations', { provider_profile_id: id, location_id: l, is_primary: i === 0 }));
      return ids.length;
    },
    expire_pending_offers() {
      const old = db.offers.filter((o) => o.status === 'pending' && Date.parse(o.expires_at) < Date.now());
      old.forEach((o) => { o.status = 'expired'; });
      return old.length;
    },
  };

  const storage = (method, path, body) => {
    if (path.startsWith('list/')) return [];
    if (path.startsWith('sign/')) {
      if (!files.has(path.slice(5))) throw new PgError(404, 'NoSuchKey', 'Object not found');
      return { signedURL: `/object/sign/${path.slice(5)}?token=test` };
    }
    if (method === 'DELETE') {
      const { prefixes = [] } = JSON.parse(body.toString() || '{}');
      prefixes.forEach((p) => files.delete(`${path}/${p}`));
      return prefixes.map((name) => ({ name }));
    }
    files.set(path, body.length);
    return { Id: randomUUID(), Key: path };
  };

  const rest = (req, url, table, body, res) => {
    const prefer = String(req.headers.prefer ?? '');
    if (table.startsWith('rpc/')) {
      const fn = rpc[table.slice(4)];
      if (!fn) throw new PgError(404, 'PGRST202', `Could not find the function public.${table.slice(4)}`);
      return fn(JSON.parse(body.toString() || '{}'));
    }
    columns(table);
    let rows;
    if (req.method === 'POST') {
      const data = JSON.parse(body.toString() || '{}');
      const conflict = url.searchParams.get('on_conflict')?.split(',');
      rows = [data].flat().map((d) => {
        const old = /resolution=merge/.test(prefer) &&
          db[table].find((x) => (conflict ?? ['id']).every((k) => String(x[k]) === String(d[k])));
        return old ? update(table, old, d) : insert(table, d);
      });
    } else {
      rows = db[table].filter(filters(table, url.searchParams));
      if (req.method === 'PATCH') { const d = JSON.parse(body.toString()); rows.forEach((r) => update(table, r, d)); if (table === 'payments' && d.status === 'succeeded') rows.forEach(completePaymentStage); }
      if (req.method === 'DELETE') db[table] = db[table].filter((r) => !rows.includes(r));
    }
    const order = split(url.searchParams.get('order') ?? '').map((o) => o.split('.'));
    order.forEach(([c]) => column(table, c));
    rows = [...rows].sort((a, b) => {
      for (const [c, dir] of order) if (a[c] !== b[c]) return (a[c] > b[c] ? 1 : -1) * (dir === 'desc' ? -1 : 1);
      return 0;
    });
    const total = rows.length, from = Number(url.searchParams.get('offset') ?? 0);
    const limit = url.searchParams.get('limit');
    rows = rows.slice(from, limit === null ? undefined : from + Number(limit));
    res.setHeader('Content-Range', `${rows.length ? `${from}-${from + rows.length - 1}` : '*'}/${/count=/.test(prefer) ? total : '*'}`);
    const out = project(table, rows, url.searchParams.get('select'));
    if (!String(req.headers.accept).includes('vnd.pgrst.object')) return out;
    if (out.length !== 1) throw new PgError(406, 'PGRST116', `The result contains ${out.length} rows`);
    return out[0];
  };

  // Comme en production (RLS) : la clé publique ne lit que les lieux et n'écrit rien.
  const PUBLIC_READ = new Set(['locations']);
  const asPublic = (req, table) => {
    if (req.headers.apikey !== 'public' || PUBLIC_READ.has(table)) return false;
    if (req.method === 'POST') throw new PgError(401, '42501', `new row violates row-level security policy for table "${table}"`);
    return true;
  };
  // Comme en production : la base crée elle-même les étapes d'un nouveau dossier.
  const createStages = (file) => db.execution_stage_templates
    .filter((t) => t.execution_type === file.execution_type && t.is_active !== false)
    .forEach((t) => insert('execution_stages', { execution_file_id: file.id, template_id: t.id, sequence_number: t.sequence_number, code: t.code, status: 'not_started', update_mode: t.update_mode ?? 'manual' }));

  // Comme en production : un paiement validé termine l'étape 7 dans la base, avant le serveur.
  const completePaymentStage = (payment) => {
    const stage = db.execution_stages.find((s) => s.execution_file_id === payment.execution_file_id && s.update_mode === 'automatic');
    if (stage) Object.assign(stage, { status: 'completed', notes: 'TrustMove payment confirmed', completed_at: new Date().toISOString() });
  };

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks), url = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    try {
      const file = url.pathname.match(/^\/storage\/v1\/object\/(.+)$/);
      const table = url.pathname.replace('/rest/v1/', '');
      if (!file && asPublic(req, table)) {
        res.setHeader('Content-Range', '*/0');
        if (String(req.headers.accept).includes('vnd.pgrst.object')) throw new PgError(406, 'PGRST116', 'The result contains 0 rows');
        res.end(req.method === 'HEAD' ? undefined : '[]');
        return;
      }
      const known = new Set((db.execution_files ?? []).map((f) => f.id));
      const out = file ? storage(req.method, decodeURIComponent(file[1]), body) : rest(req, url, table, body, res);
      if (!file && req.method === 'POST' && table === 'execution_files') db.execution_files.filter((f) => !known.has(f.id)).forEach(createStages);
      if (!file && req.method === 'POST' && !table.startsWith('rpc/')) res.statusCode = 201;
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(out));
    } catch (e) {
      const known = e instanceof PgError;
      problems.push(`${req.method} ${url.pathname.replace('/rest/v1/', '')} : ${known ? '' : 'erreur interne de la fausse base, '}${e.message}`);
      res.statusCode = known ? e.status : 500;
      res.end(JSON.stringify({ code: e.code ?? 'XX000', message: e.message, details: null, hint: null }));
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ db, insert, files, problems, server, port: server.address().port })));
}
