// One-time / idempotent initialization of WhatsApp consultation settings in
// Supabase. Migrates any legacy WHATSAPP_* values still present in .env into
// the database, then those env vars can be removed safely.
//
// Usage: node scripts/init-whatsapp-settings.mjs
// Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (+ optional legacy
// WHATSAPP_OFFICIAL_NUMBER / WHATSAPP_OFFLINE_MESSAGE) from .env.
// Never prints secret values.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of readFileSync(resolve(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const URL_BASE = env.SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_BASE || !KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants dans .env');
  process.exit(1);
}
const H = {
  apikey: KEY,
  Authorization: `Bearer ${KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

const mask = (v) => (v ? `${String(v).slice(0, 4)}…(${String(v).length} chars)` : '(empty)');

async function select(table, qs) {
  const r = await fetch(`${URL_BASE}/rest/v1/${table}?${qs}`, { headers: H });
  if (!r.ok) throw new Error(`select ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function upsert(table, rows, onConflict) {
  const r = await fetch(`${URL_BASE}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...H, Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`upsert ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}

// ---------- sources ----------
// Legacy env values are a one-time migration source only — after this script
// runs, Supabase is the single source of truth.
const legacyNumber = (env.WHATSAPP_OFFICIAL_NUMBER ?? '').replace(/\D/g, '');
const legacyOffline = env.WHATSAPP_OFFLINE_MESSAGE?.trim() ?? '';

const DEFAULT_MESSAGE = {
  fr: 'Bonjour TrustMove, je souhaite une consultation gratuite.',
  ar: 'مرحباً TrustMove، أود الحصول على استشارة مجانية.',
  en: 'Hello TrustMove, I would like a free consultation.',
};
const OFFLINE_MESSAGE = {
  fr: legacyOffline || "Hors des horaires d'ouverture : l'équipe vous répondra à la réouverture.",
  ar: 'خارج ساعات العمل: سيرد عليكم الفريق عند إعادة الفتح.',
  en: 'Outside business hours: the team will reply when we reopen.',
};

// ---------- app_settings (Réglages frontend contract) ----------
const existing = await select('app_settings', 'select=key');
const have = new Set(existing.map((r) => r.key));
const appRows = [];
const put = (key, value) => {
  if (have.has(key)) return; // never overwrite SUPER_ADMIN-managed values
  appRows.push({ key, value, is_public: false, updated_by: null, updated_at: new Date().toISOString() });
};
if (legacyNumber) put('whatsapp_number', legacyNumber);
put('whatsapp_message', DEFAULT_MESSAGE.fr);
put('whatsapp_open_hour', '9');
put('whatsapp_close_hour', '18');
put('whatsapp_off_hours_message', OFFLINE_MESSAGE.fr);
if (appRows.length) await upsert('app_settings', appRows, 'key');
console.log(`app_settings: ${appRows.length ? `+${appRows.length} inserted` : 'already configured (left untouched)'}`);

// ---------- whatsapp_settings singleton ----------
const waRows = await select('whatsapp_settings', 'select=id');
if (!waRows.length) {
  await upsert('whatsapp_settings', [{
    id: 1,
    phone_number: legacyNumber || null,
    default_message: DEFAULT_MESSAGE,
    reception_start: '09:00',
    reception_end: '18:00',
    timezone: 'Africa/Tunis',
    working_days: [1, 2, 3, 4, 5],
    outside_hours_message: OFFLINE_MESSAGE,
    is_active: true,
    updated_by: null,
    updated_at: new Date().toISOString(),
  }], 'id');
  console.log('whatsapp_settings: row id=1 created');
} else {
  console.log('whatsapp_settings: already present (left untouched)');
}

console.log('Migration summary:');
console.log(`  legacy WHATSAPP_OFFICIAL_NUMBER -> ${mask(legacyNumber)} -> app_settings.whatsapp_number / whatsapp_settings.phone_number`);
console.log(`  legacy WHATSAPP_OFFLINE_MESSAGE  -> whatsapp_off_hours_message / outside_hours_message`);
console.log('  You can now remove WHATSAPP_* from .env — the backend no longer reads them.');
