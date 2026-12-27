// Définit un nouveau mot de passe pour un compte administrateur.
//
// Usage (depuis le dossier backend) :
//   node scripts/set-admin-password.mjs            -> modifie le mot de passe
//   node scripts/set-admin-password.mjs --dry-run  -> vérifie tout sans rien écrire
//   node scripts/set-admin-password.mjs --email autre@compte.com  -> autre compte admin
//
// Le mot de passe est saisi au clavier (masqué) : il n'apparaît ni à l'écran,
// ni dans l'historique du terminal, ni dans un fichier. Il est chiffré en
// argon2id avec les mêmes paramètres que le backend (src/common/utils/password.ts),
// puis enregistré dans la table `users` de Supabase. Le compteur d'échecs de
// connexion et un éventuel verrouillage du compte sont remis à zéro.
//
// Lit SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / ARGON2_* depuis .env.

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { argon2id, argon2Verify } from 'hash-wasm';

const DRY_RUN = process.argv.includes('--dry-run');
const ADMIN_ROLES = new Set(['ADMIN', 'SUPER_ADMIN', 'RESPONSABLE_OPERATIONS']);

// ── .env ────────────────────────────────────────────────────────────────
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
for (const line of readFileSync(resolve(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const URL_BASE = env.SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_BASE || !KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants dans .env');
  process.exit(1);
}
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const ARGON2 = {
  memorySize: Number(env.ARGON2_MEMORY_COST) || 65536,
  iterations: Number(env.ARGON2_TIME_COST) || 3,
  parallelism: Number(env.ARGON2_PARALLELISM) || 4,
};

// ── Saisie clavier ──────────────────────────────────────────────────────
// Lignes lues une par une ; fonctionne aussi quand l'entrée n'est pas un
// terminal (tests), auquel cas rien n'est masqué ni affiché.
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = [];
const waiters = [];
rl.on('line', (l) => (waiters.length ? waiters.shift()(l) : lines.push(l)));
rl.on('close', () => { while (waiters.length) waiters.shift()(null); });
const nextLine = () => new Promise((res) => (lines.length ? res(lines.shift()) : waiters.push(res)));

async function ask(question) {
  process.stdout.write(question);
  const answer = await nextLine();
  if (answer === null) { console.error('\nEntrée interrompue.'); process.exit(1); }
  return answer.trim();
}

async function askHidden(question) {
  process.stdout.write(question);
  if (process.stdin.isTTY) {
    // Masque la frappe : rien n'est renvoyé à l'écran pendant la saisie.
    const write = rl._writeToOutput?.bind(rl);
    rl._writeToOutput = () => {};
    const answer = await nextLine();
    rl._writeToOutput = write;
    process.stdout.write('\n');
    if (answer === null) process.exit(1);
    return answer;
  }
  const answer = await nextLine();
  if (answer === null) { console.error('\nEntrée interrompue.'); process.exit(1); }
  return answer;
}

// ── Supabase ────────────────────────────────────────────────────────────
// Sans --email : le super administrateur.
async function findUser(email) {
  const filter = email ? `email=eq.${encodeURIComponent(email)}` : 'role=eq.SUPER_ADMIN';
  const q = `${URL_BASE}/rest/v1/users?select=id,email,role,status&${filter}`;
  const res = await fetch(q, { headers: H });
  if (!res.ok) throw new Error(`Lecture Supabase impossible (${res.status}) : ${await res.text()}`);
  const rows = await res.json();
  return rows[0] ?? null;
}

async function updatePassword(id, passwordHash) {
  const res = await fetch(`${URL_BASE}/rest/v1/users?id=eq.${id}`, {
    method: 'PATCH',
    headers: { ...H, Prefer: 'return=minimal' },
    body: JSON.stringify({ password_hash: passwordHash, failed_logins: 0, locked_until: null }),
  });
  if (!res.ok) throw new Error(`Écriture Supabase impossible (${res.status}) : ${await res.text()}`);
}

// ── Programme ───────────────────────────────────────────────────────────
console.log(`\nNouveau mot de passe administrateur TrustMove${DRY_RUN ? '  [TEST : aucune écriture]' : ''}\n`);

const at = process.argv.indexOf('--email');
const email = at > 0 ? process.argv[at + 1] : null;
const user = await findUser(email);
if (!user) { console.error(`Aucun compte ${email ?? 'SUPER_ADMIN'}.`); process.exit(1); }
if (!ADMIN_ROLES.has(user.role)) {
  console.error(`Le compte ${user.email} a le rôle ${user.role} : ce script ne modifie que les comptes administrateurs.`);
  process.exit(1);
}
console.log(`Compte trouvé : ${user.email} (rôle ${user.role}, statut ${user.status})\n`);

// En cas d'erreur de frappe, on redemande au lieu de tout arrêter.
let password;
for (;;) {
  password = await askHidden('Tapez le NOUVEAU mot de passe (8 caractères minimum, rien ne s\'affiche) : ');
  // Mêmes règles que le backend.
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    console.log('Refusé : 8 caractères minimum, avec au moins une lettre et un chiffre. Recommencez.\n');
    continue;
  }
  if ((await askHidden('Tapez-le une seconde fois : ')) === password) break;
  console.log('Les deux saisies sont différentes. Recommencez.\n');
}

if (!DRY_RUN) {
  const ok = await ask(`\nCela remplace le mot de passe de ${user.email} sur la base de PRODUCTION.\nTapez OUI pour confirmer : `);
  if (ok.toUpperCase() !== 'OUI') { console.log('Annulé. Rien n\'a été modifié.'); process.exit(0); }
}

console.log('\nChiffrement (argon2id)…');
const hash = await argon2id({
  password, salt: randomBytes(16), ...ARGON2, hashLength: 32, outputType: 'encoded',
});
if (!(await argon2Verify({ password, hash }))) { console.error('Vérification du hash échouée. Rien n\'a été modifié.'); process.exit(1); }

if (DRY_RUN) {
  console.log('Test réussi : compte trouvé, mot de passe valide, hash correct. Aucune modification faite.');
} else {
  await updatePassword(user.id, hash);
  console.log(`Mot de passe mis à jour pour ${user.email}. Vous pouvez vous connecter à l'interface admin.`);
}
rl.close();
process.exit(0);
