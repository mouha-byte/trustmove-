// Crée un compte CLIENT et un compte TRANSITAIRE pour tester l'application.
//
//   npm run comptes-test
//
// Le mot de passe (le même pour les deux) est tapé au clavier, sans s'afficher.
// Les comptes sont créés sur le vrai serveur : suspendez-les dans l'admin après
// les tests. Autre serveur : npm run comptes-test -- --url http://localhost:3000
import { createInterface } from 'node:readline';

const at = process.argv.indexOf('--url');
const base = (at > 0 ? process.argv[at + 1] : 'https://trustmove-f8gw.onrender.com').replace(/\/+$/, '');
const CLIENT = { email: 'client@trustmove.test', phone: '21600000011', firstName: 'TEST', lastName: 'Client' };
const PRO = { email: 'transitaire@trustmove.test', phone: '21600000012', firstName: 'TEST', lastName: 'Transitaire' };
const COMPANY = 'TEST TrustMove';

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = [], waiters = [];
rl.on('line', (l) => (waiters.length ? waiters.shift()(l) : lines.push(l)));
rl.on('close', () => { while (waiters.length) waiters.shift()(null); });
if (process.stdin.isTTY) rl._writeToOutput = () => {}; // la frappe reste invisible
async function askHidden(question) {
  process.stdout.write(question);
  const answer = await (lines.length ? lines.shift() : new Promise((ok) => waiters.push(ok)));
  process.stdout.write('\n');
  if (answer === null) { console.error('Annulé. Aucun compte créé.'); process.exit(1); }
  return answer;
}

process.on('uncaughtException', (e) => { console.error(`❌ Serveur injoignable ou trop lent : ${e.message}`); process.exit(1); });

async function call(method, path, body, token) {
  const res = await fetch(`${base}/api${path}`, {
    method, signal: AbortSignal.timeout(90_000), body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data: json.data ?? json, message: JSON.stringify(json.message ?? json) };
}

/** Crée le compte, ou s'y connecte s'il existe déjà avec ce mot de passe. */
async function account(label, path, body) {
  const created = await call('POST', path, body);
  if (created.ok) { console.log(`✅ ${label} créé : ${body.email}`); return created.data.access_token; }
  if (created.status === 409 || created.status === 400) {
    const login = await call('POST', '/auth/login', { identifier: body.email, password: body.password });
    if (login.ok) { console.log(`✅ ${label} existe déjà : ${body.email}`); return login.data.access_token; }
  }
  console.error(`❌ ${label} : ${created.message}`);
  process.exit(1);
}

console.log(`\nComptes de test TrustMove sur ${base}\n`);
let password;
for (;;) {
  password = await askHidden('Choisissez un mot de passe pour les deux comptes (8 caractères minimum, rien ne s\'affiche) : ');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    console.log('Refusé : 8 caractères minimum, avec au moins une lettre et un chiffre. Recommencez.\n');
    continue;
  }
  if ((await askHidden('Tapez-le une seconde fois : ')) === password) break;
  console.log('Les deux saisies sont différentes. Recommencez.\n');
}
console.log('\nCréation des comptes…');

const common = { password, preferredLanguage: 'fr' };
await account('Client', '/auth/register/client', { ...CLIENT, ...common });
const token = await account('Transitaire', '/auth/register/provider', {
  ...PRO, ...common, providerType: 'TRANSITAIRE', companyName: COMPANY, businessName: COMPANY, services: ['customs'], zones: ['rades'],
});
const profile = await call('PATCH', '/users/me/provider-profile', {
  company: COMPANY, operations: ['import', 'export'], zones: ['rades'],
  services: ['customsFormalities', 'customsDeclaration', 'inspectionAssistance', 'foreignTradeTitle', 'warehouseAssistance'],
}, token);
if (!profile.ok) { console.error(`❌ Profil du transitaire : ${profile.message}`); process.exit(1); }
console.log('✅ Profil du transitaire rempli : zone Port de Radès');
console.log(`\nDernière étape : dans l'admin, page Transitaires, ouvrez « ${COMPANY} » puis cliquez sur Approuver.`);
process.exit(0);
