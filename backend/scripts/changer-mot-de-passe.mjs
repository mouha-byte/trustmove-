// Change le mot de passe d'un compte, directement dans la base (compte de test, oubli).
//
//   node scripts/changer-mot-de-passe.mjs adresse@exemple.com
//
// Le mot de passe est tapé au clavier, sans s'afficher. Lit SUPABASE_URL et
// SUPABASE_SERVICE_ROLE_KEY dans backend/.env.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { argon2id } from 'hash-wasm';

process.loadEnvFile(new URL('../.env', import.meta.url));
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
const email = process.argv[2]?.trim().toLowerCase();
const stop = (message) => { console.error(`❌ ${message}`); process.exit(1); };
if (!email) stop('Indiquez l’adresse : node scripts/changer-mot-de-passe.mjs adresse@exemple.com');
if (!url || !key) stop('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manque dans backend/.env');

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let hidden = false; // la question s'affiche, la frappe reste invisible
rl._writeToOutput = (text) => { if (!hidden) process.stdout.write(text); };
rl.on('SIGINT', () => stop('Annulé, rien n’a changé.'));
const ask = (question) => new Promise((ok) => {
  hidden = false;
  rl.question(question, (answer) => { process.stdout.write('\n'); ok(answer); });
  hidden = true;
});

const password = await ask('Nouveau mot de passe (8 caractères, lettres et chiffres) : ');
if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) stop('Mot de passe trop faible, rien n’a changé.');
if ((await ask('Tapez-le une seconde fois : ')) !== password) stop('Les deux saisies sont différentes, rien n’a changé.');
rl.close();

// Même format argon2id que le serveur (src/common/utils/password.ts)
const password_hash = await argon2id({
  password, salt: randomBytes(16), memorySize: 65536, iterations: 3, parallelism: 4, hashLength: 32, outputType: 'encoded',
});
const res = await fetch(`${url}/rest/v1/users?email=eq.${encodeURIComponent(email)}&select=email`, {
  method: 'PATCH',
  headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation' },
  body: JSON.stringify({ password_hash, failed_logins: 0, locked_until: null }), // comme la réinitialisation du serveur
});
if (!res.ok) stop(`La base a refusé (${res.status}) : ${await res.text()}`);
const rows = await res.json();
if (!rows.length) stop(`Aucun compte avec l’adresse ${email}.`);
console.log(`✅ Mot de passe changé et compte déverrouillé : ${email}.`);
