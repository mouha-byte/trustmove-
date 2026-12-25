// Déverrouille un compte bloqué après des connexions échouées, sans toucher au mot de passe.
//
//   node scripts/deverrouiller-compte.mjs adresse@exemple.com
//
// Lit SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY dans backend/.env.
process.loadEnvFile(new URL('../.env', import.meta.url));
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
const email = process.argv[2]?.trim().toLowerCase();
const stop = (message) => { console.error(`❌ ${message}`); process.exit(1); };
if (!email) stop('Indiquez l’adresse : node scripts/deverrouiller-compte.mjs adresse@exemple.com');
if (!url || !key) stop('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manque dans backend/.env');

const res = await fetch(`${url}/rest/v1/users?email=eq.${encodeURIComponent(email)}&select=email`, {
  method: 'PATCH',
  headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation' },
  body: JSON.stringify({ failed_logins: 0, locked_until: null }),
});
if (!res.ok) stop(`La base a refusé (${res.status}) : ${await res.text()}`);
if (!(await res.json()).length) stop(`Aucun compte avec l’adresse ${email}.`);
console.log(`✅ Compte déverrouillé : ${email}.`);
