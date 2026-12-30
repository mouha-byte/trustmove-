// Idempotent seed for TrustMove reference/catalog tables.
// Usage: node scripts/seed-reference-data.mjs
// Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY from .env (or environment).
// Safe to run multiple times: rows are matched by their natural key
// (code / key / feature_code / composite) before insert.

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

const i18n = (fr, ar, en) => ({ fr, ar, en });

async function select(table, qs) {
  const r = await fetch(`${URL_BASE}/rest/v1/${table}?${qs}`, { headers: H });
  if (!r.ok) throw new Error(`select ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function insert(table, rows) {
  const r = await fetch(`${URL_BASE}/rest/v1/${table}`, {
    method: 'POST', headers: H, body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`insert ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}

// ensure(): insert rows whose `key` value is absent (matched on `matchCol`).
async function ensure(table, matchCol, rows, opts = {}) {
  const existing = await select(table, `select=${matchCol}`);
  const have = new Set(existing.map((r) => r[matchCol]));
  const missing = rows.filter((r) => !have.has(r[matchCol]));
  if (!missing.length) { console.log(`  ${table}: OK (${rows.length} rows, none missing)`); return; }
  try {
    await insert(table, missing);
  } catch (e) {
    // Some int PKs are plain int4 (no identity default) — retry with explicit ids.
    if (!opts.explicitId || !/column \\?"id\\?"/.test(String(e.message))) throw e;
    const withIds = existing.length
      ? await select(table, 'select=id&order=id.desc&limit=1')
      : [];
    let nextId = (withIds[0]?.id ?? 0) + 1;
    await insert(table, missing.map((r) => ({ id: nextId++, ...r })));
  }
  console.log(`  ${table}: +${missing.length} inserted`);
}

const now = new Date().toISOString();
const ts = { created_at: now, updated_at: now };

// ---------- statuses ----------
await ensure('statuses', 'code', [
  { code: 'ACTIVE', label_fr: 'Actif', label_ar: 'نشط', label_en: 'Active', description: 'Compte actif', is_active: true, display_order: 1, ...ts },
  { code: 'PENDING_VERIFICATION', label_fr: 'En attente de vérification', label_ar: 'قيد التحقق', label_en: 'Pending verification', description: 'Compte en attente de validation', is_active: true, display_order: 2, ...ts },
  { code: 'PENDING', label_fr: 'En attente', label_ar: 'قيد الانتظار', label_en: 'Pending', description: 'En attente', is_active: true, display_order: 3, ...ts },
  { code: 'SUSPENDED', label_fr: 'Suspendu', label_ar: 'موقوف', label_en: 'Suspended', description: 'Compte suspendu', is_active: true, display_order: 4, ...ts },
  { code: 'DISABLED', label_fr: 'Désactivé', label_ar: 'معطّل', label_en: 'Disabled', description: 'Compte désactivé', is_active: true, display_order: 5, ...ts },
  { code: 'INACTIVE', label_fr: 'Inactif', label_ar: 'غير نشط', label_en: 'Inactive', description: 'Compte inactif', is_active: true, display_order: 6, ...ts },
]);

// ---------- client_types ----------
await ensure('client_types', 'code', [
  { code: 'INDIVIDUAL', label_fr: 'Particulier', label_ar: 'فرد', label_en: 'Individual', description: 'Client particulier', is_active: true, display_order: 1, ...ts },
  { code: 'COMPANY', label_fr: 'Société', label_ar: 'شركة', label_en: 'Company', description: 'Client société', is_active: true, display_order: 2, ...ts },
]);

// ---------- provider_types ----------
await ensure('provider_types', 'code', [
  { code: 'TRANSITAIRE', label_fr: 'Transitaire', label_ar: 'مندوب تخليص', label_en: 'Customs broker', description: 'Prestataire de dédouanement', is_active: true, display_order: 1, ...ts },
  { code: 'TRANSPORTEUR', label_fr: 'Transporteur', label_ar: 'ناقل', label_en: 'Carrier', description: 'Prestataire de transport', is_active: true, display_order: 2, ...ts },
]);

// ---------- verification_statuses ----------
await ensure('verification_statuses', 'code', [
  { code: 'PENDING', label_fr: 'En attente', label_ar: 'قيد الانتظار', label_en: 'Pending', description: 'Vérification en cours', is_active: true, display_order: 1, ...ts },
  { code: 'APPROVED', label_fr: 'Approuvé', label_ar: 'مقبول', label_en: 'Approved', description: 'Vérifié et approuvé', is_active: true, display_order: 2, ...ts },
  { code: 'REJECTED', label_fr: 'Rejeté', label_ar: 'مرفوض', label_en: 'Rejected', description: 'Vérification refusée', is_active: true, display_order: 3, ...ts },
]);

// ---------- kinds ----------
await ensure('kinds', 'code', [
  { code: 'customs', label_fr: 'Dédouanement', label_ar: 'التخليص الجمركي', label_en: 'Customs clearance', description: 'Opérations douanières', is_active: true, display_order: 1, ...ts },
  { code: 'transport', label_fr: 'Transport', label_ar: 'النقل', label_en: 'Transport', description: 'Transport international', is_active: true, display_order: 2, ...ts },
  { code: 'port', label_fr: 'Port', label_ar: 'ميناء', label_en: 'Port', description: 'Port maritime', is_active: true, display_order: 3, ...ts },
  { code: 'airport', label_fr: 'Aéroport', label_ar: 'مطار', label_en: 'Airport', description: 'Aéroport', is_active: true, display_order: 4, ...ts },
  { code: 'city', label_fr: 'Ville', label_ar: 'مدينة', label_en: 'City', description: 'Ville', is_active: true, display_order: 5, ...ts },
]);

// ---------- update_modes ----------
await ensure('update_modes', 'code', [
  { code: 'manual', label_fr: 'Manuel', label_ar: 'يدوي', label_en: 'Manual', description: 'Mise à jour manuelle par le prestataire', is_active: true, display_order: 1, ...ts },
  { code: 'automatic', label_fr: 'Automatique', label_ar: 'تلقائي', label_en: 'Automatic', description: 'Mise à jour automatique par le système', is_active: true, display_order: 2, ...ts },
  { code: 'system', label_fr: 'Système', label_ar: 'النظام', label_en: 'System', description: 'Mise à jour système', is_active: true, display_order: 3, ...ts },
]);

// ---------- service_types ----------
await ensure('service_types', 'code', [
  { code: 'customs', kind: 'customs', kind_id: 1, name_i18n: i18n('Dédouanement', 'التخليص الجمركي', 'Customs clearance'), active: true },
  { code: 'transport', kind: 'transport', kind_id: 2, name_i18n: i18n('Transport international', 'النقل الدولي', 'International transport'), active: true },
], { explicitId: true });

// ---------- document_types ----------
await ensure('document_types', 'code', [
  { code: 'commercial_register', applies_to: 'provider', required_for: 'verification', name_i18n: i18n('Registre de commerce', 'السجل التجاري', 'Commercial register'), active: true },
  { code: 'patente', applies_to: 'provider', required_for: 'verification', name_i18n: i18n('Patente', 'الرخصة', 'Patente'), active: true },
  { code: 'commercial_invoice', applies_to: 'request', required_for: 'clearance', name_i18n: i18n('Facture commerciale', 'الفاتورة التجارية', 'Commercial invoice'), active: true },
  { code: 'transport_document', applies_to: 'request', required_for: 'transport', name_i18n: i18n('Document de transport', 'وثيقة النقل', 'Transport document'), active: true },
  { code: 'insurance_document', applies_to: 'request', required_for: 'optional', name_i18n: i18n('Document d\'assurance', 'وثيقة التأمين', 'Insurance document'), active: true },
  { code: 'identity', applies_to: 'provider', required_for: 'verification', name_i18n: i18n('Pièce d\'identité', 'بطاقة التعريف', 'Identity document'), active: true },
  { code: 'other', applies_to: 'any', required_for: 'optional', name_i18n: i18n('Autre document', 'وثيقة أخرى', 'Other document'), active: true },
], { explicitId: true });

// ---------- inclusion_items ----------
await ensure('inclusion_items', 'code', [
  { code: 'customs_clearance', kind: 'customs', name_i18n: i18n('Dédouanement', 'التخليص الجمركي', 'Customs clearance'), active: true },
  { code: 'transport', kind: 'transport', name_i18n: i18n('Transport', 'النقل', 'Transport'), active: true },
  { code: 'insurance', kind: 'any', name_i18n: i18n('Assurance', 'التأمين', 'Insurance'), active: true },
  { code: 'loading', kind: 'any', name_i18n: i18n('Chargement', 'التحميل', 'Loading'), active: true },
  { code: 'unloading', kind: 'any', name_i18n: i18n('Déchargement', 'التفريغ', 'Unloading'), active: true },
  { code: 'storage', kind: 'any', name_i18n: i18n('Stockage', 'التخزين', 'Storage'), active: true },
], { explicitId: true });

// ---------- roles ----------
await ensure('roles', 'code', [
  { code: 'CLIENT', name_i18n: i18n('Client', 'زبون', 'Client'), description: 'Client final', is_active: true, created_at: now },
  { code: 'TRANSITAIRE', name_i18n: i18n('Transitaire', 'مندوب تخليص', 'Customs broker'), description: 'Prestataire dédouanement', is_active: true, created_at: now },
  { code: 'TRANSPORTEUR', name_i18n: i18n('Transporteur', 'ناقل', 'Carrier'), description: 'Prestataire transport', is_active: true, created_at: now },
  { code: 'RESPONSABLE_OPERATIONS', name_i18n: i18n('Responsable opérations', 'مسؤول العمليات', 'Operations manager'), description: 'Gestion opérationnelle', is_active: true, created_at: now },
  { code: 'SUPER_ADMIN', name_i18n: i18n('Super administrateur', 'المدير العام', 'Super admin'), description: 'Administration complète', is_active: true, created_at: now },
]);

// ---------- permissions + role_permissions ----------
const ROLE_PERMS = {
  CLIENT: ['auth:register','auth:login','auth:refresh','auth:logout','auth:logout-all','auth:forgot-password','auth:reset-password','auth:me','users:read:own','users:update:own','transits:read:own','transits:create','offers:read:own','offers:select:own','payments:create','payments:read:own','notifications:read:own'],
  TRANSITAIRE: ['auth:register','auth:login','auth:refresh','auth:logout','auth:logout-all','auth:forgot-password','auth:reset-password','auth:me','users:read:own','users:update:own','professional:profile:complete','professional:documents:submit','professional:verification:read:own','transits:read:compatible','offers:create','offers:manage:own','offers:read:own','payments:read:own','notifications:read:own'],
  TRANSPORTEUR: ['auth:register','auth:login','auth:refresh','auth:logout','auth:logout-all','auth:forgot-password','auth:reset-password','auth:me','users:read:own','users:update:own','professional:profile:complete','professional:documents:submit','professional:verification:read:own','transits:read:compatible','offers:create','offers:manage:own','offers:read:own','payments:read:own','notifications:read:own'],
  RESPONSABLE_OPERATIONS: ['auth:me','users:read:own','users:update:own','transits:read:operational','transits:monitor','payments:read:operational','offers:read:operational'],
  SUPER_ADMIN: ['auth:me','users:read:own','users:update:own','users:read:all','users:update:status','users:update:roles','users:suspend','users:reactivate','roles:manage','settings:read','settings:write','audit-logs:read','payments:confirm:local','payments:read:all','transits:read:all','offers:read:all','professional:approve','professional:reject','documents:validate'],
};
const allPerms = [...new Set(Object.values(ROLE_PERMS).flat())];
await ensure('permissions', 'code', allPerms.map((code) => ({ code, description: code })));

// role_permissions has composite PK (role, permission_code) — insert missing pairs
{
  const existing = await select('role_permissions', 'select=role,permission_code');
  const have = new Set(existing.map((r) => `${r.role}|${r.permission_code}`));
  const rows = [];
  for (const [role, perms] of Object.entries(ROLE_PERMS)) {
    for (const p of perms) if (!have.has(`${role}|${p}`)) rows.push({ role, permission_code: p });
  }
  if (rows.length) await insert('role_permissions', rows);
  console.log(`  role_permissions: ${rows.length ? `+${rows.length} inserted` : 'OK'}`);
}

// ---------- execution_stage_templates ----------
const customsStages = [
  ['title', 'Titre', false, false],
  ['declaration', 'Déclaration', false, false],
  ['assignment', 'Affectation', false, false],
  ['inspection', 'Visite / Inspection', false, true],
  ['provisional_or_rejected', 'Provisoire ou rejeté', false, true],
  ['admitted_compliant', 'Admis conforme', false, false],
  ['trustmove_payment', 'Paiement TrustMove', true, false],
  ['customs_duties', 'Droits de douane', false, false],
  ['trampage_storage', 'Trampage / Stockage', false, false],
  ['goods_on_quay', 'Marchandises sur quai', false, false],
  ['completed', 'Terminé', false, false],
];
const transportStages = [
  ['factory_order', 'Commande usine', false, false],
  ['departure', 'Départ', false, false],
  ['arrival', 'Arrivée', false, false],
  ['trustmove_payment', 'Paiement TrustMove', true, false],
  ['completed', 'Terminé', false, false],
];
{
  const existing = await select('execution_stage_templates', 'select=execution_type,code');
  const have = new Set(existing.map((r) => `${r.execution_type}|${r.code}`));
  const rows = [];
  let seq = 0;
  for (const [type, list] of [['customs', customsStages], ['transport', transportStages]]) {
    for (const [code, fr, isPay, allowsOutcome] of list) {
      seq++;
      if (have.has(`${type}|${code}`)) continue;
      rows.push({
        execution_type: type, sequence_number: seq, code,
        name_i18n: i18n(fr, fr, fr),
        update_mode: isPay ? 'automatic' : 'manual',
        is_payment_stage: isPay, allows_outcome: allowsOutcome, is_active: true,
      });
    }
  }
  // sequence_number must be per execution_type — rebuild rows with per-type seq
  const rowsFixed = [];
  for (const [type, list] of [['customs', customsStages], ['transport', transportStages]]) {
    list.forEach(([code, fr, isPay, allowsOutcome], i) => {
      if (have.has(`${type}|${code}`)) return;
      rowsFixed.push({
        execution_type: type, sequence_number: i + 1, code,
        name_i18n: i18n(fr, fr, fr),
        update_mode: isPay ? 'automatic' : 'manual',
        is_payment_stage: isPay, allows_outcome: allowsOutcome, is_active: true,
      });
    });
  }
  if (rowsFixed.length) await insert('execution_stage_templates', rowsFixed);
  console.log(`  execution_stage_templates: ${rowsFixed.length ? `+${rowsFixed.length} inserted` : 'OK'}`);
}

// ---------- stage_templates (kind-based mirror) ----------
{
  const existing = await select('stage_templates', 'select=kind,code');
  const have = new Set(existing.map((r) => `${r.kind}|${r.code}`));
  const rows = [];
  for (const [kind, list] of [['customs', customsStages], ['transport', transportStages]]) {
    list.forEach(([code, fr, isPay, hasOutcome], i) => {
      if (have.has(`${kind}|${code}`)) return;
      rows.push({
        kind, kind_id: kind === 'customs' ? 1 : 2, seq: i + 1, code, name_i18n: i18n(fr, fr, fr),
        update_mode: isPay ? 'automatic' : 'manual',
        update_mode_id: isPay ? 2 : 1,
        is_payment_stage: isPay, has_outcome: hasOutcome,
      });
    });
  }
  if (rows.length) await insertAutoId('stage_templates', rows);
  console.log(`  stage_templates: ${rows.length ? `+${rows.length} inserted` : 'OK'}`);
}

// insertAutoId(): like insert() but assigns explicit ids when the PK has no default.
async function insertAutoId(table, rows) {
  try {
    return await insert(table, rows);
  } catch (e) {
    if (!/column \\?"id\\?"/.test(String(e.message))) throw e;
    const top = await select(table, 'select=id&order=id.desc&limit=1');
    let nextId = (top[0]?.id ?? 0) + 1;
    return insert(table, rows.map((r) => ({ id: nextId++, ...r })));
  }
}

// ---------- regions + locations (Tunisia) ----------
const regions = [
  ['tunis', 'TN', i18n('Tunis', 'تونس', 'Tunis')],
  ['sousse', 'TN', i18n('Sousse', 'سوسة', 'Sousse')],
  ['sfax', 'TN', i18n('Sfax', 'صفاقس', 'Sfax')],
  ['bizerte', 'TN', i18n('Bizerte', 'بنزرت', 'Bizerte')],
  ['nabeul', 'TN', i18n('Nabeul', 'نابل', 'Nabeul')],
  ['monastir', 'TN', i18n('Monastir', 'المنستير', 'Monastir')],
  ['gabes', 'TN', i18n('Gabès', 'قابس', 'Gabès')],
  ['gafsa', 'TN', i18n('Gafsa', 'قفصة', 'Gafsa')],
  ['kairouan', 'TN', i18n('Kairouan', 'القيروان', 'Kairouan')],
  ['jendouba', 'TN', i18n('Jendouba', 'جندوبة', 'Jendouba')],
];
{
  const existing = await select('regions', 'select=code');
  const have = new Set(existing.map((r) => r.code));
  const missing = regions.filter(([c]) => !have.has(c)).map(([code, country, name_i18n]) => ({ code, country, name_i18n, active: true }));
  if (missing.length) await insertAutoId('regions', missing);
  console.log(`  regions: ${missing.length ? `+${missing.length} inserted` : 'OK'}`);
}
const regionId = {};
for (const r of await select('regions', 'select=id,code')) regionId[r.code] = r.id;
const kindId = {};
for (const k of await select('kinds', 'select=id,code')) kindId[k.code] = k.id;
{
  const locs = [
    ['port_rades', 'port', 'TN', 'tunis', i18n('Port de Rades', 'ميناء رادس', 'Port of Rades')],
    ['port_bizerte', 'port', 'TN', 'bizerte', i18n('Port de Bizerte', 'ميناء بنزرت', 'Port of Bizerte')],
    ['port_sfax', 'port', 'TN', 'sfax', i18n('Port de Sfax', 'ميناء صفاقس', 'Port of Sfax')],
    ['port_sousse', 'port', 'TN', 'sousse', i18n('Port de Sousse', 'ميناء سوسة', 'Port of Sousse')],
    ['port_monastir', 'port', 'TN', 'monastir', i18n('Port de Monastir', 'ميناء المنستير', 'Port of Monastir')],
    ['port_zerzis', 'port', 'TN', 'gabes', i18n('Port de Zarzis', 'ميناء جرجيس', 'Port of Zarzis')],
    ['airport_tunis', 'airport', 'TN', 'tunis', i18n('Aéroport Tunis-Carthage', 'مطار تونس قرطاج', 'Tunis-Carthage Airport')],
    ['airport_djerba', 'airport', 'TN', 'gabes', i18n('Aéroport Djerba-Zarzis', 'مطار جربة جرجيس', 'Djerba-Zarzis Airport')],
    ['airport_sfax', 'airport', 'TN', 'sfax', i18n('Aéroport de Sfax', 'مطار صفاقس', 'Sfax Airport')],
    ['airport_tabarka', 'airport', 'TN', 'jendouba', i18n('Aéroport de Tabarka', 'مطار طبرقة', 'Tabarka Airport')],
    ['city_tunis', 'city', 'TN', 'tunis', i18n('Tunis', 'تونس', 'Tunis')],
    ['city_sousse', 'city', 'TN', 'sousse', i18n('Sousse', 'سوسة', 'Sousse')],
    ['city_sfax', 'city', 'TN', 'sfax', i18n('Sfax', 'صفاقس', 'Sfax')],
    ['poste', 'city', 'TN', null, i18n('Poste — colis postaux', 'البريد — طرود بريدية', 'Post — postal parcels')],
    ['shenzhen', 'port', 'CN', null, i18n('Shenzhen (port / usine)', 'شنتشن (ميناء / مصنع)', 'Shenzhen (port / factory)')],
    ['ningbo', 'port', 'CN', null, i18n('Ningbo-Zhoushan (port)', 'نينغبو-تشوشان (ميناء)', 'Ningbo-Zhoushan (port)')],
    ['shanghai', 'port', 'CN', null, i18n('Shanghai (port)', 'شنغهاي (ميناء)', 'Shanghai (port)')],
    ['guangzhou', 'port', 'CN', null, i18n('Guangzhou (port / usine)', 'قوانغتشو (ميناء / مصنع)', 'Guangzhou (port / factory)')],
    ['yiwu', 'city', 'CN', null, i18n('Yiwu (zone commerciale)', 'ييوو (منطقة تجارية)', 'Yiwu (commercial zone)')],
    ['qingdao', 'port', 'CN', null, i18n('Qingdao (port)', 'تشينغداو (ميناء)', 'Qingdao (port)')],
    ['airport_shenzhen', 'airport', 'CN', null, i18n('Aéroport de Shenzhen', 'مطار شنتشن', 'Shenzhen Airport')],
    ['airport_pudong', 'airport', 'CN', null, i18n('Aéroport de Shanghai-Pudong', 'مطار شنغهاي بودونغ', 'Shanghai Pudong Airport')],
    ['airport_canton', 'airport', 'CN', null, i18n('Aéroport de Canton', 'مطار قوانغتشو', 'Guangzhou Airport')],
  ];
  const existing = await select('locations', 'select=code');
  const have = new Set(existing.map((r) => r.code));
  const missing = locs.filter(([c]) => !have.has(c)).map(([code, kind, country, reg, name_i18n]) => ({
    code, kind, kind_id: kindId[kind] ?? null, country, region_id: regionId[reg] ?? null, name_i18n, active: true,
  }));
  if (missing.length) await insertAutoId('locations', missing);
  console.log(`  locations: ${missing.length ? `+${missing.length} inserted` : 'OK'}`);
}

// ---------- notification_templates ----------
await ensure('notification_templates', 'code', [
  { code: 'OFFER_RECEIVED', locale: 'fr', title: 'Nouvelle offre reçue', body: 'Un prestataire a soumis une offre pour votre demande.' },
  { code: 'OFFER_SELECTED', locale: 'fr', title: 'Offre sélectionnée', body: 'Votre offre a été sélectionnée par le client.' },
  { code: 'REQUEST_CREATED', locale: 'fr', title: 'Demande créée', body: 'Votre demande a été enregistrée.' },
  { code: 'PAYMENT_CONFIRMED', locale: 'fr', title: 'Paiement confirmé', body: 'Votre paiement a été confirmé.' },
  { code: 'STAGE_UPDATED', locale: 'fr', title: 'Étape mise à jour', body: 'Une étape de votre dossier a été mise à jour.' },
]);

// ---------- exchange_rates ----------
{
  const existing = await select('exchange_rates', 'select=currency');
  const have = new Set(existing.map((r) => r.currency));
  const missing = [
    { currency: 'TND', rate_to_tnd: 1, as_of: now.slice(0, 10), source: 'seed' },
    { currency: 'USD', rate_to_tnd: 3.10, as_of: now.slice(0, 10), source: 'seed' },
    { currency: 'EUR', rate_to_tnd: 3.35, as_of: now.slice(0, 10), source: 'seed' },
  ].filter((r) => !have.has(r.currency));
  if (missing.length) await insert('exchange_rates', missing);
  console.log(`  exchange_rates: ${missing.length ? `+${missing.length} inserted` : 'OK'}`);
}

// ---------- commission_settings ----------
await ensure('commission_settings', 'service_type', [
  { service_type: 'customs', commission_rate: 10, calculation_basis: 'offer_total', currency: 'TND', is_active: true, effective_from: '2024-01-01T00:00:00Z', ...ts },
  { service_type: 'transport', commission_rate: 10, calculation_basis: 'offer_total', currency: 'TND', is_active: true, effective_from: '2024-01-01T00:00:00Z', ...ts },
]);

// ---------- platform_features ----------
{
  const existing = await select('platform_features', 'select=feature_code');
  const have = new Set(existing.map((r) => r.feature_code));
  const rows = [
    ['customs_requests', i18n('Demandes de dédouanement', 'طلبات التخليص الجمركي', 'Customs requests'), true],
    ['transport_requests', i18n('Demandes de transport', 'طلبات النقل', 'Transport requests'), false],
    ['whatsapp_consultation', i18n('Consultation WhatsApp', 'استشارة واتساب', 'WhatsApp consultation'), true],
    ['customs_estimator', i18n('Estimateur douanier', 'حاسبة الجمارك', 'Customs estimator'), false],
    ['ai_assistant', i18n('Assistant IA', 'مساعد ذكي', 'AI assistant'), false],
  ].filter(([c]) => !have.has(c)).map(([feature_code, name_i18n, is_enabled]) => ({
    feature_code, name_i18n, description: null, is_enabled, updated_at: now,
  }));
  if (rows.length) await insert('platform_features', rows);
  console.log(`  platform_features: ${rows.length ? `+${rows.length} inserted` : 'OK'}`);
}

console.log('\nSeed terminé.');
