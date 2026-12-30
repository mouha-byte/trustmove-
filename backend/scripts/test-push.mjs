// Envoie une notification de test à un seul compte : node scripts/test-push.mjs <email>
// La clé OneSignal est demandée en saisie masquée ; elle n'est ni affichée ni enregistrée.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const APP_ID = '150e02ee-32ff-4478-b0ce-6313b154e188';
const email = process.argv[2]?.trim().toLowerCase();
if (!email || !process.stdin.isTTY) { console.error('Usage, dans un terminal : node scripts/test-push.mjs <email>'); process.exit(1); }

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^"|"$/g, '')]));
const db = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
const users = await (await fetch(`${env.SUPABASE_URL}/rest/v1/users?select=id&email=eq.${encodeURIComponent(email)}`, { headers: db })).json();
if (!users[0]) { console.error('Compte introuvable.'); process.exit(1); }

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const key = await new Promise((ok) => { rl.question('Clé API OneSignal (invisible), puis Entrée : ', ok); rl._writeToOutput = () => {}; });
rl.close();

const res = await fetch('https://api.onesignal.com/notifications', {
  method: 'POST',
  headers: { Authorization: `Key ${key.trim()}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    app_id: APP_ID, target_channel: 'push', include_aliases: { external_id: [users[0].id] },
    headings: { en: 'Test TrustMove' }, contents: { en: 'Les notifications fonctionnent.' },
  }),
});
const body = await res.json().catch(() => ({}));
console.log(`\nOneSignal ${res.status}`, body.errors ? JSON.stringify(body.errors) : body.id ? 'acceptée' : 'sans identifiant');
