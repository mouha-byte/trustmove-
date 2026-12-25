// Prépare un essai de paiement : le client crée une demande, le transitaire envoie une offre,
// le client la choisit. Il ne reste qu'à payer l'étape 7 dans l'application.
//
//   node scripts/offre-test.mjs testtt@gmail.com
//
// Les mots de passe sont tapés au clavier, sans s'afficher. La demande est créée sur le
// vrai serveur. Autre serveur : ajoutez --url http://localhost:3000
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const at = args.indexOf('--url');
const base = (at >= 0 ? args.splice(at, 2)[1] : 'https://trustmove-f8gw.onrender.com').replace(/\/+$/, '');
const clientEmail = args[0];
const stop = (message) => { console.error(`\n❌ ${message}`); process.exit(1); };
if (!clientEmail) stop('Indiquez l’adresse du client : node scripts/offre-test.mjs client@exemple.com');

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const lines = [], waiters = [];
let hidden = false;
if (process.stdin.isTTY) rl._writeToOutput = (text) => { if (!hidden) process.stdout.write(text); };
rl.on('line', (l) => (waiters.length ? waiters.shift()(l) : lines.push(l)));
rl.on('SIGINT', () => stop('Annulé.'));
rl.on('close', () => { while (waiters.length) waiters.shift()(null); });
async function ask(question, secret) {
  process.stdout.write(question);
  hidden = secret;
  const answer = await (lines.length ? lines.shift() : new Promise((ok) => waiters.push(ok)));
  hidden = false;
  if (secret) process.stdout.write('\n');
  if (answer === null) stop('Annulé.');
  return answer.trim();
}

process.on('uncaughtException', (e) => stop(`Serveur injoignable ou trop lent : ${e.message}`));

async function call(what, method, path, body, token) {
  const res = await fetch(`${base}/api${path}`, {
    method, signal: AbortSignal.timeout(90_000), body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) stop(`${what} : ${res.status} ${JSON.stringify(json.message ?? json)}`);
  return json.data ?? json;
}

// Une seule tentative : plusieurs mots de passe faux verrouillent le compte.
async function signIn(email, password, role) {
  const session = await call(`Connexion de ${email}`, 'POST', '/auth/login', { identifier: email, password });
  const token = session.access_token ?? session.accessToken;
  const me = await call(`Profil de ${email}`, 'GET', '/users/me', null, token);
  if (me.role !== role) stop(`${email} n’est pas un compte ${role} (rôle : ${me.role}).`);
  return { token, me };
}

console.log(`\nEssai de paiement sur ${base}\n`);
const client = await signIn(clientEmail, await ask(`Mot de passe du client ${clientEmail} : `, true), 'CLIENT');
const proEmail = await ask('E-mail du transitaire approuvé : ');
const pro = await signIn(proEmail, await ask('Mot de passe du transitaire : ', true), 'TRANSITAIRE');

// La demande part dans une zone du transitaire, pour qu'il ait le droit d'y répondre.
const places = { rades: 'port_rades', sousse: 'port_sousse', souche: 'port_sousse', sfax: 'port_sfax', carthage: 'airport_tunis', monastir: 'port_monastir' };
const zone = (pro.me.providerProfile?.zones ?? []).find((z) => places[z]) ?? 'rades';
const locations = await call('Liste des lieux', 'GET', '/reference/locations');
const location = locations.find((l) => l.code === places[zone]);
if (!location) stop(`Lieu introuvable pour la zone ${zone}.`);

const request = await call('Création de la demande', 'POST', '/transits', {
  origin: 'CN', destination: 'TN', portAirport: places[zone], destinationLocationId: location.id,
  originAddress: 'shanghai', destinationAddress: zone, commercialValue: 1000, currency: 'TND',
  goodsType: 'Test', goodsDescription: 'TEST paiement', goodsQuantity: 1, goodsUnit: 'packages',
}, client.token);
console.log('✅ Demande créée');
const offer = await call('Envoi de l’offre', 'POST', '/offers',
  { requestType: 'TRANSIT', requestId: request.id, amount: 100, currency: 'TND', serviceDurationDays: 3 }, pro.token);
console.log('✅ Offre envoyée (100 DT)');
await call('Choix de l’offre', 'POST', `/offers/${offer.id}/accept`, { offerId: offer.id }, client.token);
console.log('✅ Offre choisie');
console.log(`\nDans l’application, connectez-vous avec ${clientEmail}, ouvrez la demande « TEST paiement » et touchez le bouton de paiement de l’étape 7.`);
console.log('Attention : sur une passerelle ClicToPay de production, le paiement débite réellement la carte.');
rl.close();
