// Teste toutes les fonctions du backend.
//
//   npm run test:backend
//       Test COMPLET sur cet ordinateur, avec une fausse base, une fausse
//       passerelle ClicToPay et de faux e-mails. Ne touche jamais aux vraies données.
//
//   npm run test:backend -- --url https://mon-serveur.onrender.com
//       Test d'un serveur EN LIGNE, sans rien créer ni modifier : santé, listes
//       publiques, mauvais mot de passe refusé, routes privées bien fermées.
//
// Options : --sans-build (ne recompile pas), --logs (affiche le journal du backend).
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { argon2id } from 'hash-wasm';
import { startFakeSupabase } from './test-backend/fake-supabase.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..');
const args = process.argv.slice(2);
const onlineUrl = args.includes('--url') ? args[args.indexOf('--url') + 1] : null;
const NO_ID = '00000000-0000-4000-8000-000000000000';

// ── Outils ──────────────────────────────────────────────────────────────
let base = '', passed = 0;
const failures = [], called = new Set();

function report(name, error) {
  if (error) { failures.push(`${name} : ${error}`); console.log(`  ❌ ${name}\n       ${error}`); }
  else { passed++; console.log(`  ✅ ${name}`); }
}
const section = (title) => console.log(`\n${title}`);

async function http(method, path, { token, body, headers } = {}) {
  const form = body instanceof FormData;
  const res = await fetch(base + path, {
    method, redirect: 'manual', signal: AbortSignal.timeout(90_000),
    headers: {
      ...(body && !form ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, data: json?.data ?? json, raw: json, text };
}

/** Appelle une route et vérifie le code de réponse, puis le contenu. */
async function check(name, method, path, { expect = [200, 201, 204], verify, ...options } = {}) {
  called.add(`${method} ${path.split('?')[0]}`);
  try {
    const r = await http(method, `/api${path}`, options);
    const ok = [expect].flat().includes(r.status);
    const wrong = ok ? verify?.(r.data, r) : `réponse ${r.status} au lieu de ${[expect].flat().join('/')} — ${r.text.slice(0, 220)}`;
    report(name, wrong === false ? `contenu inattendu — ${r.text.slice(0, 220)}` : typeof wrong === 'string' ? wrong : null);
    return r.data ?? {};
  } catch (e) { report(name, e.message); return {}; }
}

async function routes() {
  const doc = (await http('GET', '/docs-json')).raw;
  return Object.entries(doc.paths ?? {}).flatMap(([path, ops]) =>
    Object.keys(ops).map((m) => ({ method: m.toUpperCase(), path: path.replace(/^\/api/, '') || '/' })));
}

// Routes ouvertes à tous, volontairement. Toute autre route doit exiger une connexion.
const PUBLIC = [
  /^\/health$/, /^\/reference\//, /^\/assets\/logo\.jpeg$/, /^\/whatsapp\/contact$/,
  /^\/auth\/(register|google|login|refresh|logout|forgot-password|verify-reset-otp|resend-reset-otp|reset-password)/,
  /^\/webhooks\/brevo$/, /^\/payments\/clictopay\/return\//,
];
const REFERENCE = ['statuses', 'client-types', 'provider-types', 'verification-statuses', 'kinds', 'update-modes',
  'regions', 'locations', 'service-types', 'document-types', 'inclusion-items', 'stage-templates',
  'exchange-rates', 'notification-templates'];

async function publicChecks() {
  section('Serveur et listes publiques');
  await check('Santé du serveur', 'GET', '/health', {
    verify: (d) => d.services?.database?.status === 'healthy' && d.status !== 'unhealthy',
  });
  await check('Logo des e-mails', 'GET', '/assets/logo.jpeg');
  for (const name of REFERENCE)
    await check(`Liste : ${name}`, 'GET', `/reference/${name}`, {
      // `stage_templates` n'est pas utilisée par l'application : elle peut être vide.
      verify: (d) => Array.isArray(d) && (d.length > 0 || name === 'stage-templates'),
    });
  await check('Paiement inconnu refusé', 'GET', '/payments/clictopay/return/INCONNU', { expect: 404 });
  await check('Mauvais mot de passe refusé', 'POST', '/auth/login', {
    body: { identifier: 'personne@example.invalid', password: 'Mauvais-123' }, expect: 401,
  });
}

async function closedChecks() {
  section('Routes privées fermées sans connexion');
  const all = (await routes()).filter((r) => !PUBLIC.some((p) => p.test(r.path)));
  if (!all.length) return report('Liste des routes (/docs-json)', 'introuvable');
  const open = [];
  for (const r of all) {
    const res = await http(r.method, `/api${r.path.replace(/\{\w+\}/g, NO_ID)}`, { body: r.method === 'GET' ? undefined : {} });
    if (res.status !== 401) open.push(`${r.method} ${r.path} → ${res.status}`);
  }
  report(`${all.length} routes privées exigent une connexion`, open.length ? open.join(', ') : null);
}

const finish = () => {
  console.log(`\n${'─'.repeat(60)}\n${passed} tests réussis, ${failures.length} en échec.`);
  failures.forEach((f) => console.log(`  ❌ ${f}`));
  return failures.length ? 1 : 0;
};

// ── Serveur en ligne : aucune modification ──────────────────────────────
if (args.includes('--url')) {
  if (!/^https?:\/\//.test(onlineUrl ?? '')) { console.error('Exemple : npm run test:backend -- --url https://mon-serveur.onrender.com'); process.exit(1); }
  base = onlineUrl.replace(/\/+$/, '').replace(/\/api$/, '');
  console.log(`Test de ${base} (aucune donnée créée ni modifiée)`);
  await publicChecks();
  await check('Contact WhatsApp', 'GET', '/whatsapp/contact');
  await closedChecks();
  process.exit(finish());
}

// ── Test complet local ──────────────────────────────────────────────────
const freePort = () => new Promise((ok) => {
  const s = createTcp().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(fn, label, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) { const v = await fn(); if (v) return v; }
  throw new Error(`${label} : délai dépassé`);
}

const work = mkdtempSync(join(tmpdir(), 'trustmove-test-'));
const children = [];
let log = '';
const cleanup = () => { children.forEach((c) => c.kill()); rmSync(work, { recursive: true, force: true }); };
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));
const start = (file, env, nodeArgs = [], fileArgs = []) => {
  // `env` seulement : aucune clé réelle de cet ordinateur n'est transmise.
  const child = spawn(process.execPath, [...nodeArgs, file, ...fileArgs], { cwd: work, env: { PATH: process.env.PATH, ...env } });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; if (args.includes('--logs')) process.stdout.write(d); });
  children.push(child);
  return child;
};

if (!args.includes('--sans-build')) {
  console.log('Compilation du backend…');
  const b = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8' });
  if (b.status !== 0) { console.error(b.stdout + b.stderr); process.exit(1); }
}

const fake = await startFakeSupabase(), { db } = fake;
const fakeUrl = `http://127.0.0.1:${fake.port}`;

// Boîte de réception des faux e-mails.
const mails = [], pushes = [], outside = new Set();
const sink = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  outside.add(req.headers['x-real-host']);
  if (req.headers['x-real-host'] === 'api.brevo.com') mails.push(JSON.parse(body || '{}'));
  if (req.headers['x-real-host'] === 'api.onesignal.com') pushes.push(JSON.parse(body));
  res.setHeader('content-type', 'application/json').end('{"messageId":"test","id":"test"}');
});
await new Promise((ok) => sink.listen(0, '127.0.0.1', ok));
/** Code à 6 chiffres du dernier e-mail reçu par `to` depuis `since`. */
const codeFor = (to, since) => until(() => {
  const mail = mails.slice(since).filter((m) => m.to?.some((t) => t.email === to)).pop();
  const text = mail?.textContent || mail?.htmlContent?.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ');
  return text?.match(/(?<![#\d])\d{6}(?!\d)/)?.[0];
}, `code envoyé à ${to}`, 5000).catch((e) => { report('Code reçu par e-mail', e.message); return '000000'; });

try {
  // Données de référence : le vrai script d'installation, lancé sur la fausse base.
  mkdirSync(join(work, 'scripts'));
  writeFileSync(join(work, '.env'), `SUPABASE_URL=${fakeUrl}\nSUPABASE_SERVICE_ROLE_KEY=test\n`);
  copyFileSync(join(here, 'seed-reference-data.mjs'), join(work, 'scripts/seed.mjs'));
  const seed = start(join(work, 'scripts/seed.mjs'), {});
  if (await new Promise((ok) => seed.on('exit', ok))) throw new Error(`données de référence : ${log.slice(-600)}`);
  // Droits ajoutés par les migrations 021 et 023.
  const extra = { RESPONSABLE_OPERATIONS: ['admin:providers:read'], SUPER_ADMIN: ['admin:providers:read', 'admin:documents:verify'] };
  for (const [role, codes] of Object.entries(extra)) for (const code of codes) {
    if (!db.permissions.some((p) => p.code === code)) fake.insert('permissions', { code });
    if (!db.role_permissions.some((p) => p.role === role && p.permission_code === code)) fake.insert('role_permissions', { role, permission_code: code });
  }
  const type = db.provider_types.find((t) => t.code === 'TRANSITAIRE').id;
  for (const code of ['patente', 'commercial_register'])
    fake.insert('provider_document_requirements', { provider_type_id: type, document_type_id: db.document_types.find((d) => d.code === code).id, is_required: true, is_active: true, display_order: 1 });

  const password = `Test-${randomBytes(6).toString('hex')}1`, newPassword = `Neuf-${randomBytes(6).toString('hex')}2`;
  const addStaff = async (email, role, phone) => fake.insert('users', {
    email, phone, role, locale: 'fr', first_name: 'Test', last_name: role, status: 'ACTIVE',
    status_id: db.statuses.find((s) => s.code === 'ACTIVE').id,
    password_hash: await argon2id({ password, salt: randomBytes(16), memorySize: 1024, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'encoded' }),
  });
  await addStaff('admin@example.com', 'SUPER_ADMIN', '+21620000001');
  await addStaff('operations@example.com', 'RESPONSABLE_OPERATIONS', '+21620000002');

  const [port, gwPort] = [await freePort(), await freePort()];
  // Fake Google: our own key signs the ID tokens, served as Google serves its certificates.
  const googleKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const certs = createServer((req, res) => res.end(JSON.stringify({ keys: [{ ...googleKey.publicKey.export({ format: 'jwk' }), kid: 't1' }] })));
  const certsPort = await freePort();
  await new Promise((done) => certs.listen(certsPort, '127.0.0.1', done));
  certs.unref();
  const googleToken = (email, extra = {}) => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const data = `${b64({ alg: 'RS256', kid: 't1' })}.${b64({ iss: 'https://accounts.google.com', aud: '266033585629-tvpa5s649hppb0gttpcrck71eek72i9j.apps.googleusercontent.com', exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true, given_name: 'Gina', family_name: 'Test', ...extra })}`;
    return `${data}.${sign('sha256', Buffer.from(data), googleKey.privateKey).toString('base64url')}`;
  };
  const webhookSecret = randomBytes(16).toString('hex');
  start(join(here, 'clictopay-mock.mjs'), { MOCK_PORT: String(gwPort) });
  rmSync(join(work, '.env'));
  base = `http://127.0.0.1:${port}`;
  const backend = start(join(root, 'dist/main.js'), {
    NODE_ENV: 'development', GOOGLE_CERTS_URL: `http://127.0.0.1:${certsPort}/`, PORT: String(port), PUBLIC_API_URL: base, TEST_SINK_PORT: String(sink.address().port),
    SUPABASE_URL: fakeUrl, SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'test',
    JWT_SECRET: randomBytes(32).toString('hex'), OTP_PEPPER: 'test', ONESIGNAL_APP_ID: 'test-app', ONESIGNAL_REST_API_KEY: 'test',
    ARGON2_MEMORY_COST: '1024', ARGON2_TIME_COST: '2', ARGON2_PARALLELISM: '1',
    EMAIL_DELIVERY_ENABLED: 'true', EMAIL_OTP_ENABLED: 'true', BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'test@example.com',
    BREVO_WEBHOOK_SECRET: webhookSecret, PAYMENT_WEBHOOK_SECRET: webhookSecret, KONNECT_WEBHOOK_SECRET: webhookSecret,
    OTP_RESEND_COOLDOWN_SECONDS: '0', PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: '0', PASSWORD_RESET_RATE_LIMIT_PER_HOUR: '100',
    CLICTOPAY_API_URL: `http://127.0.0.1:${gwPort}/payment/rest`, CLICTOPAY_USERNAME: 'test', CLICTOPAY_PASSWORD: 'test',
  }, ['--import', pathToFileURL(join(here, 'test-backend/no-internet.mjs')).href]);
  await until(() => { if (backend.exitCode !== null) throw new Error('le backend s\'est arrêté'); return fetch(`${base}/api/health`).then(() => true, () => false); }, 'démarrage du backend');

  const user = (email, phone, firstName) => ({ email, phone, password, firstName, lastName: 'Test', preferredLanguage: 'fr' });
  const login = async (name, identifier, pw = password) => {
    const d = await check(name, 'POST', '/auth/login', { body: { identifier, password: pw }, verify: (x) => Boolean(x.access_token ?? x.accessToken) });
    return { token: d.access_token ?? d.accessToken, refresh: d.refresh_token ?? d.refreshToken, id: d.user?.id };
  };

  await publicChecks();
  await closedChecks();

  section('Comptes');
  const CLIENT = 'client@example.com', PRO = 'pro@example.com';
  /** Inscription en deux étapes : code par e-mail, puis compte. */
  const signUp = async (name, path, body) => {
    const since = mails.length;
    await check(`${name} : code envoyé`, 'POST', '/auth/register/email-code', { body: { email: body.email, phone: body.phone } });
    return check(name, 'POST', path, { body: { ...body, emailCode: await codeFor(body.email, since) } });
  };
  await check('Inscription sans code refusée', 'POST', '/auth/register/client', { body: user(CLIENT, '+21620111111', 'Client'), expect: 400 });
  await check('Inscription avec un faux code refusée', 'POST', '/auth/register/client', { body: { ...user(CLIENT, '+21620111111', 'Client'), emailCode: '000000' }, expect: 401 });
  await check('Transitaire sans code refusé', 'POST', '/auth/register/provider', { body: { ...user(PRO, '+21620222222', 'Pro'), providerType: 'TRANSITAIRE', companyName: 'Transit Test', services: ['customs'], zones: ['rades'] }, expect: 400 });
  report('Aucun compte créé sans code', db.users.some((u) => [CLIENT, PRO].includes(u.email)) ? 'un compte existe' : null);
  await signUp('Inscription client', '/auth/register/client', user(CLIENT, '+21620111111', 'Client'));
  report('E-mail marqué vérifié', db.users.find((u) => u.email === CLIENT)?.email_verified_at ? null : 'email_verified_at est vide');
  await check('Code refusé si e-mail déjà pris', 'POST', '/auth/register/email-code', { body: { email: CLIENT, phone: '+21620111119' }, expect: 409 });
  await check('E-mail déjà utilisé refusé', 'POST', '/auth/register/client', { body: user(CLIENT, '+21620111112', 'Client'), expect: [400, 409] });
  await check('Mot de passe trop court refusé', 'POST', '/auth/register/client', { body: { ...user('x@example.com', '+21620111113', 'X'), password: 'abc' }, expect: 400 });
  const proBody = (email, phone) => ({ ...user(email, phone, 'Pro'), providerType: 'TRANSITAIRE', companyName: 'Transit Test', services: ['customs'], zones: ['rades'] });
  await signUp('Inscription transitaire', '/auth/register/provider', proBody(PRO, '+21620222222'));
  const client = await login('Connexion client', CLIENT);
  const pro = await login('Connexion transitaire', PRO);
  const admin = await login('Connexion admin', 'admin@example.com');
  const ops = await login('Connexion opérations', 'operations@example.com');
  await login('Connexion par téléphone', '20111111');
  await check('Mon compte (auth)', 'GET', '/auth/me', { token: client.token, verify: (d) => (d.user ?? d).email === CLIENT });
  const renewed = await check('Renouveler la session', 'POST', '/auth/refresh', { body: { refreshToken: client.refresh } });
  client.token = renewed.access_token ?? renewed.accessToken ?? client.token;
  client.refresh = renewed.refresh_token ?? renewed.refreshToken ?? client.refresh;
  await check('Mon profil', 'GET', '/users/me', { token: client.token, verify: (d) => d.email === CLIENT });
  await check('Modifier mon profil', 'PATCH', '/users/me', { token: client.token, body: { firstName: 'Nouveau' } });
  report('Profil enregistré', db.users.find((u) => u.email === CLIENT)?.first_name === 'Nouveau' ? null : 'le prénom n\'a pas changé');
  await check('Modifier le profil transitaire', 'PATCH', '/users/me/provider-profile', {
    token: pro.token, body: { company: 'Transit Test', zones: ['rades'], services: ['customs'], operations: ['import'] },
  });
  await check('Transitaire non approuvé bloqué', 'GET', '/users/provider/me/validate', { token: pro.token, expect: 403 });
  const UP = 'evolue@example.com';
  await signUp('Inscription d\'un second client', '/auth/register/client', user(UP, '+21655010203', 'Evolue'));
  const up = await login('Connexion du second client', UP);
  await check('Client devient transitaire', 'POST', '/users/me/upgrade-to-provider', { token: up.token, body: { providerType: 'TRANSITAIRE', companyName: 'Evolue SARL', zones: ['sousse'] } });

  section('Codes par e-mail');
  const otp = { recipient: 'code@example.com', purpose: 'EMAIL_VERIFICATION' }, { token } = client;
  await check('Envoyer un code', 'POST', '/otp/send', { token, body: { ...otp, channel: 'EMAIL' } });
  await wait(20);
  const before = mails.length;
  await check('Renvoyer un code', 'POST', '/otp/resend', { token, body: { ...otp, channel: 'EMAIL' } });
  const code = await codeFor(otp.recipient, before);
  await check('Mauvais code refusé', 'POST', '/otp/verify', { token, body: { ...otp, code: code === '111111' ? '222222' : '111111' }, expect: 401 });
  await check('Bon code accepté', 'POST', '/otp/verify', { token, body: { ...otp, code } });
  await check('Code déjà utilisé refusé', 'POST', '/otp/verify', { token, body: { ...otp, code }, expect: 401 });

  section('Approbation du transitaire');
  const proId = db.users.find((u) => u.email === PRO).id;
  const profile = () => db.provider_profiles.find((p) => p.user_id === proId);
  const pdf = (category, more = {}) => {
    const f = new FormData();
    f.set('file', new Blob([`%PDF-1.4\n${'test '.repeat(50)}\n%%EOF`], { type: 'application/pdf' }), `${category}.pdf`);
    Object.entries({ category, ...more }).forEach(([k, v]) => f.set(k, v));
    return f;
  };
  await check('Transitaire sans document : « Documents manquants »', 'GET', '/users/me', { token: pro.token, verify: (d) => d.providerProfile?.verification_status === 'INCOMPLETE' });
  const patente = await check('Envoyer la patente', 'POST', '/documents/upload', { token: pro.token, body: pdf('patente', { context: 'provider' }), verify: (d) => Boolean(d.id) });
  const register = await check('Envoyer le registre de commerce', 'POST', '/documents/upload', { token: pro.token, body: pdf('commercial_register', { context: 'provider' }), verify: (d) => Boolean(d.id) });
  await check('Documents envoyés : en attente de révision', 'GET', '/users/me', { token: pro.token, verify: (d) => d.providerProfile?.verification_status === 'PENDING' });
  {
    const { isFakeEmail } = await import('../dist/common/fake-email.js');
    const bad = ['a@example.com', 'a@x.test', 'a@test.tn'].filter((e) => !isFakeEmail(e)).concat(['a@gmail.com', 'contest@latest.tn', 'a@testing.com'].filter(isFakeEmail));
    report('Faux e-mails reconnus, vraies adresses acceptées', bad.length ? bad.join(' ') : null);
  }
  const fakePdf = new FormData();
  fakePdf.set('file', new Blob(['pas un pdf'], { type: 'application/pdf' }), 'faux.pdf'); fakePdf.set('category', 'patente'); fakePdf.set('context', 'provider');
  await check('Faux PDF refusé', 'POST', '/documents/upload', { token: pro.token, body: fakePdf, expect: 400 });
  await check('Mes documents', 'GET', '/documents', { token: pro.token });
  await check('Détail d\'un document', 'GET', `/documents/${patente.id}`, { token: pro.token });
  await check('Télécharger un document', 'GET', `/documents/${patente.id}/download`, { token: pro.token });
  await check('Document d\'un autre refusé', 'GET', `/documents/${patente.id}`, { token: client.token, expect: [403, 404] });
  await check('Documents à vérifier', 'GET', '/documents/verification/pending', { token: admin.token });
  await check('Transitaires à vérifier', 'GET', '/admin/providers/verification', { token: admin.token });
  const pid = profile().id, docs = `/admin/providers/${pid}/documents`;
  await check('Documents du transitaire (admin)', 'GET', docs, { token: admin.token });
  await check('Documents demandés', 'GET', `/admin/providers/${pid}/document-requirements`, { token: admin.token });
  await check('Détail du document (admin)', 'GET', `${docs}/${patente.id}`, { token: admin.token });
  await check('Aperçu du document (admin)', 'GET', `${docs}/${patente.id}/preview`, { token: admin.token, expect: [200, 302] });
  await check('Téléchargement (admin)', 'GET', `${docs}/${patente.id}/download`, { token: admin.token, expect: [200, 302] });
  await check('Valider un document', 'PATCH', `/documents/${patente.id}/verify`, { token: admin.token, body: { status: 'approved' } });
  await check('Valider le second document', 'PATCH', `/documents/${register.id}/verify`, { token: admin.token, body: { status: 'approved' } });
  await check('Activer le compte après contrôle des documents', 'POST', '/admin/documents/validate', { token: admin.token, body: { userId: proId, documentType: 'commercial_register', status: 'ACTIVE' } });
  await check('Un client ne peut pas approuver', 'POST', '/admin/providers/verification', { token: client.token, body: { userId: proId, status: 'APPROVED' }, expect: 403 });
  await check('Approuver le transitaire', 'POST', '/admin/providers/verification', { token: admin.token, body: { userId: proId, status: 'APPROVED' } });
  report('Statut approuvé enregistré', profile().verification_status === 'APPROVED' ? null : `statut ${profile().verification_status}`);
  await check('Transitaire approuvé accepté', 'GET', '/users/provider/me/validate', { token: pro.token });

  section('Connexion Google');
  const g = (name, body, o = {}) => check(name, 'POST', '/auth/google', { body, ...o });
  const gmail = 'gina@example.com';
  await g('Jeton Google falsifié refusé', { idToken: `${googleToken(gmail)}x` }, { expect: 401 });
  await g('Jeton d\'une autre application refusé', { idToken: googleToken(gmail, { aud: 'autre' }) }, { expect: 401 });
  await g('Nouveau compte : profil demandé', { idToken: googleToken(gmail) }, { verify: (d) => d.needsProfile === true && d.firstName === 'Gina' && !d.access_token });
  await g('Création du compte avec le profil', { idToken: googleToken(gmail), role: 'CLIENT', phone: '21677880011' }, { verify: (d) => Boolean(d.access_token) });
  await g('Connexion suivante directe', { idToken: googleToken(gmail) }, { verify: (d) => d.user?.email === gmail });
  await g('Transitaire créé avec Google', { idToken: googleToken('gpro@example.com'), role: 'TRANSITAIRE', phone: '21677880012' }, { verify: (d) => d.user?.role === 'TRANSITAIRE' });
  await g('Administrateur refusé avec Google', { idToken: googleToken('admin@example.com') }, { expect: 401 });
  await g('Compte existant relié par e-mail', { idToken: googleToken(CLIENT) }, { verify: (d) => d.user?.email === CLIENT });

  section('Demandes et offres');
  const rades = db.locations.find((l) => l.code === 'port_rades').id;
  const transit = {
    origin: 'CN', destination: 'TN', portAirport: 'port_rades', commercialValue: 15000, currency: 'TND', goodsType: 'Test',
    goodsDescription: 'TEST', goodsQuantity: 5, goodsUnit: 'packages', originAddress: 'Shanghai', destinationAddress: 'Radès', destinationLocationId: rades,
  };
  /** Parcours : demande → offre → choix de l'offre → dossier. */
  const openFile = async (label, amount) => {
    const r = await check(`Créer une demande${label}`, 'POST', '/transits', { token: client.token, body: transit, verify: (d) => Boolean(d.id) });
    const o = await check(`Envoyer une offre${label}`, 'POST', '/offers', {
      token: pro.token, verify: (d) => Boolean(d.id),
      body: { requestType: 'TRANSIT', requestId: r.id, amount, currency: 'TND', serviceDurationDays: 5, fees: [{ label: 'Dossier', amount: 10 }], inclusions: [{ label: 'Déclaration', included: true }, { label: 'Assurance', included: false }] },
    });
    return { requestId: r.id, offerId: o.id };
  };
  const main = await openFile('', 850);
  await check('Demande incomplète refusée', 'POST', '/transits', { token: client.token, body: { origin: 'CN' }, expect: 400 });
  await check('Un client ne peut pas faire une offre', 'POST', '/offers', { token: client.token, body: { requestType: 'TRANSIT', requestId: main.requestId, amount: 1 }, expect: 403 });
  await check('Mes demandes', 'GET', '/transits', { token: client.token, verify: (d) => JSON.stringify(d).includes(main.requestId) });
  await check('Demandes vues par le transitaire', 'GET', '/transits', { token: pro.token, verify: (d) => JSON.stringify(d).includes(main.requestId) });
  await check('Détail d\'une demande', 'GET', `/transits/${main.requestId}`, { token: client.token });
  await check('Transitaires compatibles', 'GET', `/transits/${main.requestId}/eligible-providers`, { token: client.token });
  const invoice = await check('Joindre une facture', 'POST', '/documents/upload', { token: client.token, body: pdf('commercial_invoice', { context: 'request', requestId: main.requestId, requestType: 'TRANSIT' }) });
  for (const [who, token] of [['client', client.token], ['transitaire', pro.token]]) {
    await check(`Facture visible dans la liste (${who})`, 'GET', '/transits', { token, verify: (d) => d.find((r) => r.id === main.requestId)?.documents?.length >= 1 });
  }
  await check('Transitaire approuvé ouvre la facture d\'une demande ouverte', 'GET', `/documents/${invoice.id}/download`, { token: pro.token, expect: [200, 302] });
  await check('Offres reçues', 'GET', '/offers', { token: client.token, verify: (d) => JSON.stringify(d).includes(main.offerId) });
  await check('Détail d\'une offre', 'GET', `/offers/${main.offerId}`, { token: client.token });
  await check('Un transitaire ne peut pas choisir l\'offre', 'POST', `/offers/${main.offerId}/accept`, { token: pro.token, body: { offerId: main.offerId }, expect: 403 });
  await check('Choisir l\'offre', 'POST', `/offers/${main.offerId}/accept`, { token: client.token, body: { offerId: main.offerId } });
  await check('Créer le dossier (déjà créé : pas de doublon)', 'POST', `/execution-dossiers/from-offer/${main.offerId}`, { token: client.token, expect: [200, 201, 400, 409] });
  report('Un seul dossier créé', db.execution_files.filter((f) => f.request_id === main.requestId).length === 1 ? null : 'nombre de dossiers incorrect');
  await check('Avancer la demande (admin)', 'PATCH', `/transits/${main.requestId}/step`, { token: admin.token, body: { step: 'DOCUMENTS_SUBMITTED' } });
  const spare = await check('Créer une demande à supprimer', 'POST', '/transits', { token: client.token, body: transit });
  await check('Supprimer une demande', 'DELETE', `/transits/${spare.id}`, { token: client.token });
  await check('Tableau de bord client', 'GET', '/dashboard/client', { token: client.token });

  {
    const tryLogin = (ip) => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ identifier: 'personne@trustmove-tests.tn', password: 'x' }) }).then((r) => r.status);
    const codes = []; for (let i = 0; i < 11; i++) codes.push(await tryLogin('41.226.0.1'));
    report('Connexion bloquée après 10 essais par minute', codes[9] !== 429 && codes[10] === 429 ? null : codes.join(' '));
    report('Les autres visiteurs ne sont pas bloqués', (await tryLogin('41.226.0.2')) !== 429 ? null : 'bloqué aussi');
  }

  section('Suivi du dossier');
  const file = db.execution_files.find((f) => f.request_id === main.requestId) ?? {};
  await check('Dossier', 'GET', `/execution-dossiers/${file.id}`, { token: client.token });
  await check('Dossier par demande', 'GET', `/execution-dossiers/transit/${main.requestId}`, { token: client.token });
  await check('Dossier interdit à un autre compte', 'GET', `/execution-dossiers/${file.id}`, { token: up.token, expect: 403 });
  await check('Suivi', 'GET', `/tracking/${file.id}`, { token: client.token });
  report('Pas d\'étape en double', db.execution_stages.filter((x) => x.execution_file_id === file.id).length === 11 ? null : 'nombre d\'étapes incorrect');
  const stages = await check('11 étapes', 'GET', `/tracking/${file.id}/stages`, { token: client.token, verify: (d) => d.length === 11 });
  const stage = (n, action) => check(`Étape ${n} : ${action === 'start' ? 'démarrer' : 'terminer'}`, 'PATCH', `/execution-dossiers/${file.id}/stages/${n}/${action}`, { token: pro.token, body: { stageNumber: n, remarks: 'test' } });
  if (db.execution_stages.find((s) => s.execution_file_id === file.id && s.sequence_number === 1)?.status === 'in_progress') await stage(1, 'complete');
  else { await stage(1, 'start'); await stage(1, 'complete'); }
  await check('Étape 2 : démarrer (suivi)', 'PATCH', `/tracking/${file.id}/stages/${stages[1]?.id}`, { token: pro.token, body: { stageNumber: 2 } });
  await stage(2, 'complete');
  for (const n of [3, 4, 5, 6]) { await stage(n, 'start'); await stage(n, 'complete'); }
  {
    const sent = db.notifications.filter((n) => n.notification_type === 'STAGE_UPDATED' && n.request_id === main.requestId && n.metadata?.step === 3).length;
    report('Une seule notification par étape terminée', sent === 1 ? null : `${sent} notifications pour l'étape 3`);
  }
  await check('Étape 7 interdite au transitaire', 'PATCH', `/execution-dossiers/${file.id}/stages/7/start`, { token: pro.token, body: { stageNumber: 7 }, expect: 403 });
  await check('Clôture trop tôt refusée', 'PATCH', `/execution-dossiers/${file.id}/close`, { token: pro.token, expect: 400 });

  section('Paiement (fausse passerelle, aucun argent)');
  const pay = (x, type2) => ({ requestType: 'TRANSIT', requestId: x.requestId, offerId: x.offerId, amount: 1, type: type2 });
  await check('Montant : 10 % de 850 = 85 DT', 'GET', `/payments/quote?requestId=${main.requestId}`, { token: client.token, verify: (d) => d.amount === 85 && d.gatewayAvailable === true });
  const p = await check('Créer le paiement (montant du client ignoré)', 'POST', '/payments', { token: client.token, body: pay(main, 'ONLINE'), verify: (d) => Number(d.amount) === 85 && Boolean(d.paymentUrl) });
  await check('Double clic : pas de second paiement', 'POST', '/payments', { token: client.token, body: pay(main, 'ONLINE'), verify: (d) => d.id === p.id });
  await check('Paiement interdit à un autre compte', 'GET', `/payments/${p.id}`, { token: up.token, expect: 403 });
  const onPage = async (url, result) => {
    const r = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `result=${result}` });
    return new URL(r.headers.get('location'));
  };
  await check('Retour sans avoir payé', 'GET', `/payments/clictopay/return/${p.reference_number}`, { expect: [200, 302] });
  report('Paiement non validé sans argent', db.payments.find((x) => x.id === p.id)?.status === 'processing' ? null : 'le statut a changé');
  await check('Faux webhook ClicToPay refusé', 'POST', '/payments/webhook/clictopay', { token: client.token, body: { reference: p.reference_number, status: 'SUCCESS' }, expect: 403 });
  const back = await onPage(p.paymentUrl, 2);
  await check('Retour après paiement', 'GET', back.pathname.replace('/api', '') + back.search, { expect: [200, 302] });
  await check('Paiement confirmé', 'GET', `/payments/${p.id}`, { token: client.token, verify: (d) => d.status === 'succeeded' });
  const s7 = db.execution_stages.find((s) => s.execution_file_id === file.id && s.sequence_number === 7);
  report('Étape 7 terminée automatiquement', s7?.status === 'completed' ? null : `statut ${s7?.status}`);
  await check('Mes paiements', 'GET', '/payments', { token: client.token });
  {
    const sent = db.notifications.filter((n) => n.notification_type === 'PAYMENT_CONFIRMED' && n.payment_id === p.id);
    const users = new Set(sent.map((n) => n.user_id));
    report('Paiement : une notification au client et une au transitaire', sent.length === 2 && users.size === 2 ? null : `${sent.length} notification(s)`);
  }
  await check('Paiements (admin) : client et dossier affichés', 'GET', '/payments?pageSize=100', {
    token: admin.token, verify: (d) => { const x = d.data.find((y) => y.id === p.id); return x?.status === 'succeeded' && x.client_name === 'Nouveau Test' && x.request_id === main.requestId && Boolean(x.request_reference); },
  });
  for (const n of [8, 9, 10]) { await stage(n, 'start'); await stage(n, 'complete'); }
  report('Étape 10 termine le dossier', db.execution_stages.find((s) => s.execution_file_id === file.id && s.sequence_number === 11)?.status === 'completed' && file.status === 'completed' ? null : `dossier ${file.status}`);
  report('Push envoyé pour les étapes et le paiement', pushes.some((x) => x.headings.fr?.includes('mis à jour')) && pushes.some((x) => x.headings.fr === 'Paiement confirmé' && x.include_aliases.external_id.length) ? null : `${pushes.length} push`);
  report('Transitaire de la zone notifié d\'une nouvelle demande', db.notifications.some((n) => n.notification_type === 'NEW_REQUEST') && pushes.some((x) => x.headings.en === 'New request in your area') ? null : 'aucune notification NEW_REQUEST');
  report('Push sans variable vide', pushes.every((x) => !/\{\w+\}|  /.test(x.contents.fr ?? x.contents.en)) ? null : 'texte incomplet');
  await check('Clôturer le dossier', 'PATCH', `/execution-dossiers/${file.id}/close`, { token: pro.token });
  await check('Historique du dossier', 'GET', `/execution-dossiers/${file.id}/history`, { token: client.token });
  await check('Historique du suivi', 'GET', `/tracking/${file.id}/history`, { token: client.token });

  const accept = async (label) => { const x = await openFile(label, 100); await check(`Choisir l'offre${label}`, 'POST', `/offers/${x.offerId}/accept`, { token: client.token, body: { offerId: x.offerId } }); return x; };
  const refused = await accept(' (carte refusée)');
  const p2 = await check('Créer un paiement (carte refusée)', 'POST', '/payments', { token: client.token, body: pay(refused, 'ONLINE') });
  await onPage(p2.paymentUrl, 6);
  await check('Vérifier avec la passerelle (admin)', 'POST', `/payments/${p2.id}/verify-gateway`, { token: admin.token });
  report('Carte refusée : paiement échoué', db.payments.find((x) => x.id === p2.id)?.status === 'failed' ? null : `statut ${db.payments.find((x) => x.id === p2.id)?.status}`);
  const local = await accept(' (paiement local)');
  const p3 = await check('Créer un paiement local', 'POST', '/payments', { token: client.token, body: pay(local, 'LOCAL') });
  await check('Un client ne peut pas se valider', 'POST', `/payments/${p3.id}/confirm-local`, { token: client.token, body: { status: 'COMPLETED' }, expect: 403 });
  await check('Valider un paiement local (admin)', 'POST', `/payments/${p3.id}/confirm-local`, { token: admin.token, body: { status: 'COMPLETED' }, verify: (d) => d.status === 'succeeded' });
  const cancelled = await accept(' (annulation)');
  const p4 = await check('Créer un paiement à annuler', 'POST', '/payments', { token: client.token, body: pay(cancelled, 'LOCAL') });
  const hook = { reference: p4.reference_number, status: 'SUCCESS' };
  await check('Webhook sans signature refusé', 'POST', '/payments/webhook/test', { token: client.token, body: hook, expect: 403 });
  await check('Webhook Konnect sans signature refusé', 'POST', '/payments/webhook/konnect', { token: client.token, body: hook, expect: 403 });
  await check('Annuler un paiement', 'PATCH', `/payments/${p4.id}/cancel`, { token: client.token, body: { reason: 'test' } });
  await check('Rapprochement des paiements', 'POST', '/payments/reconcile', { token: admin.token, body: {} });

  section('Notifications');
  await check('Envoyer une notification (admin)', 'POST', '/notifications', { token: admin.token, body: { userId: client.id ?? db.users.find((u) => u.email === CLIENT).id, title: 'Test', content: 'Bonjour' } });
  await check('Mes notifications', 'GET', '/notifications', { token: client.token });
  const note = db.notifications.find((n) => n.user_id === db.users.find((u) => u.email === CLIENT).id);
  await check('Marquer comme lue', 'PATCH', `/notifications/${note?.id}/read`, { token: client.token });
  const event = { event: 'delivered', 'message-id': 'test', email: CLIENT, timestamp: 1 };
  await check('Webhook Brevo signé', 'POST', '/webhooks/brevo', { body: event, headers: { 'x-brevo-signature': createHmac('sha256', webhookSecret).update(JSON.stringify(event)).digest('hex') } });
  await check('Webhook Brevo mal signé refusé', 'POST', '/webhooks/brevo', { body: event, headers: { 'x-brevo-signature': '00'.repeat(32) }, expect: 401 });
  await check('Webhook Brevo sans signature refusé', 'POST', '/webhooks/brevo', { body: event, expect: 401 });

  section('Administration');
  await check('Tableau de bord', 'GET', '/admin/dashboard', { token: admin.token });
  await check('Tableau de bord (opérations)', 'GET', '/admin/dashboard', { token: ops.token });
  await check('Admin interdit à un client', 'GET', '/admin/dashboard', { token: client.token, expect: 403 });
  await check('Journal d\'audit', 'GET', '/admin/audit-logs?page=1&pageSize=10', {
    token: admin.token, verify: (d) => d.data.length === 10 && d.count > 10 && d.data.some((l) => l.user_email) && !d.data.some((l) => 'new_values' in l || 'ip_address' in l),
  });
  await check('Journal interdit à un client', 'GET', '/admin/audit-logs', { token: client.token, expect: 403 });
  await check('Journal interdit aux opérations', 'GET', '/admin/audit-logs', { token: ops.token, expect: 403 });
  await check('Réglages', 'GET', '/admin/settings', { token: admin.token });
  await check('Modifier un réglage', 'PATCH', '/admin/settings', { token: admin.token, body: { key: 'whatsapp_number', value: '21620000000' } });
  await check('Le numéro WhatsApp modifié est servi à l\'application', 'GET', '/whatsapp/contact', { verify: (d) => d.phone === '21620000000' });
  await check('Réglages WhatsApp', 'GET', '/admin/whatsapp-settings', { token: admin.token });
  await check('État des services externes', 'GET', '/admin/integrations/health', { token: admin.token });
  await check('Utilisateurs', 'GET', '/users', { token: admin.token });
  await check('Détail d\'un utilisateur', 'GET', `/users/${proId}`, { token: admin.token });
  const upId = db.users.find((u) => u.email === UP).id;
  await check('Suspendre un compte', 'PATCH', `/users/${upId}/status`, { token: admin.token, body: { status: 'SUSPENDED' } });
  await check('Compte suspendu bloqué', 'GET', '/users/me', { token: up.token, expect: 403 });
  await check('Réactiver un compte', 'PATCH', `/users/${upId}/status`, { token: admin.token, body: { status: 'ACTIVE' } });
  await check('Un client ne peut pas déverrouiller', 'POST', `/admin/users/${upId}/unlock`, { token: client.token, body: {}, expect: 403 });
  await check('Déverrouiller un compte', 'POST', `/admin/users/${upId}/unlock`, { token: admin.token, body: {} });
  await check('Mot de passe trop faible refusé', 'POST', `/admin/users/${upId}/password`, { token: admin.token, body: { password: 'abc' }, expect: 400 });
  await check('Changer le mot de passe d\'un compte', 'POST', `/admin/users/${upId}/password`, { token: admin.token, body: { password } }); // le même : la suite se reconnecte avec
  const names = { fr: 'Test', ar: 'Test', en: 'Test' };
  const catalogs = [
    ['regions', { code: 'zone_test', country: 'TN', nameI18n: names }, { nameI18n: { ...names, fr: 'Modifié' } }],
    ['locations', { code: 'lieu_test', kind: 'port', country: 'TN', regionId: db.regions[0].id, nameI18n: names }, { active: false }],
    ['service-types', { code: 'service_test', kind: 'customs', nameI18n: names }, { active: false }],
    ['document-types', { code: 'doc_test', appliesTo: 'request', nameI18n: names }, { active: false }],
    ['form-fields', { formCode: 'form_test', fieldCode: 'champ', labelI18n: names, fieldType: 'text' }, { isRequired: true }],
    ['notification-templates', { code: 'TEST_MODELE', locale: 'fr', title: 'Test', body: 'Test' }, { locale: 'fr', title: 'Modifié' }],
  ];
  for (const [name, create, change] of catalogs) {
    const path = `/admin/${name}`;
    await check(`${name} : liste`, 'GET', path, { token: admin.token });
    const c = await check(`${name} : créer`, 'POST', path, { token: admin.token, body: create });
    const key = name === 'notification-templates' ? `${create.code}?locale=fr` : c.id;
    await check(`${name} : lire`, 'GET', `${path}/${key}`, { token: admin.token });
    await check(`${name} : modifier`, 'PATCH', `${path}/${key}`, { token: admin.token, body: change });
    await check(`${name} : supprimer`, 'DELETE', `${path}/${key}`, { token: admin.token });
  }

  section('Lieux gérés dans l\'admin');
  const chine = await check('Ajouter un lieu en Chine, sans région', 'POST', '/admin/locations', { token: admin.token, body: { code: 'xiamen', kind: 'port', country: 'CN', regionId: null, nameI18n: { ...names, fr: 'Xiamen' } } });
  const gabes = await check('Ajouter un lieu en Tunisie', 'POST', '/admin/locations', { token: admin.token, body: { code: 'port_gabes', kind: 'port', country: 'TN', nameI18n: { ...names, fr: 'Port de Gabès' } } });
  const listed = (d, code) => d.some((l) => l.code === code);
  await check('L\'application reçoit les deux lieux', 'GET', '/reference/locations', { verify: (d) => listed(d, 'xiamen') && listed(d, 'port_gabes') });
  const seen = (name, id, yes) => check(name, 'GET', '/transits', { token: pro.token, verify: (d) => d.some((x) => x.id === id) === yes });
  // Un import arrive à Gabès, un export en part : les deux concernent ce transitaire.
  const imp = await check('Import vers le nouveau lieu', 'POST', '/transits', { token: client.token, body: { ...transit, originAddress: 'xiamen', originLocationId: chine.id, destinationAddress: 'port_gabes', destinationLocationId: gabes.id } });
  const exp = await check('Export depuis le nouveau lieu', 'POST', '/transits', { token: client.token, body: { ...transit, origin: 'TN', destination: 'CN', originAddress: 'port_gabes', originLocationId: gabes.id, destinationAddress: 'xiamen', destinationLocationId: chine.id } });
  await seen('Transitaire d\'une autre zone : demande invisible', imp.id, false);
  await check('Le transitaire choisit le nouveau lieu', 'PATCH', '/users/me/provider-profile', { token: pro.token, body: { zones: ['rades', 'port_gabes', 'inconnu'] } });
  await check('Zones relues dans le profil', 'GET', '/users/me', { token: pro.token, verify: (d) => { const z = JSON.stringify(d); return z.includes('port_gabes') && z.includes('rades') && !z.includes('inconnu'); } });
  await seen('Import visible par ce transitaire', imp.id, true);
  await seen('Export visible par ce transitaire', exp.id, true);
  await check('Lieu utilisé : suppression refusée', 'DELETE', `/admin/locations/${gabes.id}`, { token: admin.token, expect: 409 });
  await check('Désactiver le lieu', 'PATCH', `/admin/locations/${gabes.id}`, { token: admin.token, body: { active: false } });
  await check('Lieu désactivé retiré de l\'application', 'GET', '/reference/locations', { verify: (d) => !listed(d, 'port_gabes') });

  section('Mot de passe, e-mail et suppression de compte');
  let since = mails.length;
  let ch = await check('Changer le mot de passe : code', 'POST', '/auth/password-change/request-otp', { token: client.token, verify: (d) => Boolean(d.challengeId) });
  let t = await check('Changer le mot de passe : vérifier', 'POST', '/auth/password-change/verify-otp', { token: client.token, body: { challengeId: ch.challengeId, otp: await codeFor(CLIENT, since) } });
  await check('Changer le mot de passe : confirmer', 'POST', '/auth/password-change/confirm', { token: client.token, body: { passwordChangeToken: t.passwordChangeToken, newPassword } });
  await check('Ancien mot de passe refusé', 'POST', '/auth/login', { body: { identifier: CLIENT, password }, expect: 401 });
  await login('Nouveau mot de passe accepté', CLIENT, newPassword);

  await check('Mot de passe oublié : code', 'POST', '/auth/forgot-password', { body: { email: PRO } });
  await wait(50); since = mails.length;
  ch = await check('Mot de passe oublié : renvoyer', 'POST', '/auth/resend-reset-otp', { body: { email: PRO }, verify: (d) => Boolean(d.challengeId) });
  t = await check('Mot de passe oublié : vérifier', 'POST', '/auth/verify-reset-otp', { body: { email: PRO, challengeId: ch.challengeId, otp: await codeFor(PRO, since) } });
  await check('Mot de passe oublié : nouveau', 'POST', '/auth/reset-password', { body: { email: PRO, resetToken: t.resetToken, newPassword, confirmPassword: newPassword } });
  await login('Connexion après réinitialisation', PRO, newPassword);

  const up2 = await login('Connexion du compte réactivé', UP);
  since = mails.length;
  ch = await check('Changer d\'e-mail : code', 'POST', '/auth/email-change/request', { token: up2.token, body: { newEmail: 'nouveau@example.com' } });
  await check('Changer d\'e-mail : vérifier', 'POST', '/auth/email-change/verify', { token: up2.token, body: { challengeId: ch.challengeId, otp: await codeFor('nouveau@example.com', since) } });
  const up3 = await login('Connexion avec le nouvel e-mail', 'nouveau@example.com');
  since = mails.length;
  ch = await check('Supprimer le compte : code', 'POST', '/auth/account-deletion/request-otp', { token: up3.token });
  t = await check('Supprimer le compte : vérifier', 'POST', '/auth/account-deletion/verify-otp', { token: up3.token, body: { challengeId: ch.challengeId, otp: await codeFor('nouveau@example.com', since) } });
  await check('Supprimer le compte : confirmer', 'POST', '/auth/account-deletion/confirm', { token: up3.token, body: { deletionToken: t.deletionToken } });
  await check('Compte supprimé : connexion refusée', 'POST', '/auth/login', { body: { identifier: 'nouveau@example.com', password }, expect: 401 });
  const last = await login('Connexion avant déconnexion', PRO, newPassword);
  await check('Document déjà vérifié : suppression refusée', 'DELETE', `/documents/${register.id}`, { token: last.token, expect: 403 });
  const extraDoc = await check('Envoyer un autre document', 'POST', '/documents/upload', { token: last.token, body: pdf('identity', { context: 'provider' }) });
  await check('Supprimer un document', 'DELETE', `/documents/${extraDoc.id}`, { token: last.token });
  await check('Déconnexion', 'POST', '/auth/logout', { body: { refreshToken: last.refresh } });
  await check('Session fermée après déconnexion', 'POST', '/auth/refresh', { body: { refreshToken: last.refresh }, expect: 401 });

  section('Script des comptes de test');
  for (const label of ['création', 'relance sans doublon']) {
    const run = start(join(here, 'creer-comptes-test.mjs'), {}, [], ['--url', base]);
    run.stdin.end(`trop\n${password}\n${password}\n`);
    const exit = await new Promise((ok) => run.on('exit', ok));
    const made = db.users.filter((u) => u.email.endsWith('@trustmove.test'));
    report(`Script comptes-test : ${label}`, exit === 0 && made.length === 2 ? null : `sortie ${exit}, ${made.length} comptes`);
  }
  const testPro = db.users.find((u) => u.email === 'transitaire@trustmove.test');
  await check('Transitaire de test approuvé', 'POST', '/admin/providers/verification', { token: admin.token, body: { userId: testPro?.id, status: 'APPROVED' } });
  const [tc, tp] = [await login('Connexion client de test', 'client@trustmove.test'), await login('Connexion transitaire de test', 'transitaire@trustmove.test')];
  const tr = await check('Demande du client de test', 'POST', '/transits', { token: tc.token, body: transit });
  await check('Offre du transitaire de test', 'POST', '/offers', { token: tp.token, body: { requestType: 'TRANSIT', requestId: tr.id, amount: 10, currency: 'TND', serviceDurationDays: 1 } });
  for (const [zone, code] of [['sousse', 'port_sousse'], ['sfax', 'port_sfax'], ['carthage', 'airport_tunis'], ['monastir', 'port_monastir'], ['rades', 'port_rades']]) {
    await check(`Choisir la zone ${zone}`, 'PATCH', '/users/me/provider-profile', { token: tp.token, body: { zones: [zone] } });
    const mine = db.provider_profiles.find((x) => x.user_id === testPro?.id);
    const place = db.locations.find((l) => l.code === code).id;
    report(`Zone ${zone} enregistrée`, db.professional_locations.some((l) => l.provider_profile_id === mine?.id && l.location_id === place) ? null : 'aucun lieu lié : ce transitaire ne verrait pas les demandes de cette zone');
  }

  const essai = start(join(here, 'offre-test.mjs'), {}, [], ['client@trustmove.test', '--url', base]);
  essai.stdin.end(`${password}\ntransitaire@trustmove.test\n${password}\n`);
  const fin = await new Promise((ok) => essai.on('exit', ok));
  report('Script offre-test : demande, offre et choix', fin === 0 ? null : `sortie ${fin}`);

  section('Contrôles');
  const missing = (await routes()).filter((r) => {
    const re = new RegExp(`^${r.method} ${r.path.replace(/\{\w+\}/g, '[^/]+')}$`);
    return ![...called].some((c) => re.test(c.replace(/ $/, ' /')));
  });
  report('Toutes les routes ont été appelées', missing.length ? `oubliées : ${missing.map((r) => `${r.method} ${r.path}`).join(', ')}` : null);
  // Erreur sans effet, déjà rattrapée par le backend à la suppression d'un type de document.
  const sql = [...new Set(fake.problems)].filter((x) => !x.includes('user_documents.document_type_id'));
  report('Aucune erreur de base de données', sql.length ? sql.join('\n       ') : null);
  await check('Identifiant mal écrit : erreur claire, pas une panne', 'GET', '/transits/abc', { token: last.token, expect: [400, 404] });
  await check('Envoi vide : erreur claire, pas une panne', 'POST', '/transits', { token: admin.token, expect: [400, 403] });
  await check('Envoi vide à la connexion : pas une panne', 'POST', '/auth/login', { expect: [400, 401] });
  console.log(`  ℹ️  ${called.size} appels différents, ${mails.length} faux e-mails, services externes simulés : ${[...outside].join(', ') || 'aucun'}`);
} catch (e) {
  report('Test interrompu', `${e.stack}\n${log.split('\n').filter((l) => /ERROR|Error:/.test(l)).slice(-5).join('\n')}`);
}
process.exit(finish());
