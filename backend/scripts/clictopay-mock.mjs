// Fausse passerelle ClicToPay pour les tests locaux : AUCUN paiement réel.
//
//   npm run clictopay:mock        (port 4010, ou MOCK_PORT)
//
// Dans backend/.env, pour les tests uniquement :
//   CLICTOPAY_API_URL=http://localhost:4010/payment/rest
//   CLICTOPAY_USERNAME=mock
//   CLICTOPAY_PASSWORD=mock
//
// MOCK_PUBLIC_URL : adresse de cette page vue par le téléphone
// (émulateur Android : http://10.0.2.2:4010).
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.MOCK_PORT) || 4010;
const PUBLIC_URL = process.env.MOCK_PUBLIC_URL || `http://localhost:${PORT}`;
const orders = new Map();

const body = async (req) => {
  let s = '';
  for await (const chunk of req) s += chunk;
  return Object.fromEntries(new URLSearchParams(s));
};

const page = (o) => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Simulation de paiement</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f2f5f9;color:#0b2540}
header{background:#b45309;color:#fff;padding:14px;text-align:center;font-weight:700}
main{max-width:420px;margin:24px auto;background:#fff;border-radius:16px;padding:24px;text-align:center}
strong{display:block;font-size:34px;margin:12px 0}
button{width:100%;padding:16px;margin-top:12px;border:0;border-radius:12px;font-size:16px;font-weight:600;background:#0b4a82;color:#fff}
button.no{background:#e5e9ef;color:#0b2540}</style></head>
<body><header>SIMULATION — aucun paiement réel</header><main>
<div>Commande ${o.orderNumber.replace(/[^\w-]/g, '')}</div><strong>${(o.amount / 1000).toFixed(3)} DT</strong>
<form method="post"><button name="result" value="2">Simuler un paiement réussi</button>
<button class="no" name="result" value="6">Simuler un refus</button></form></main></body></html>`;

createServer(async (req, res) => {
  const path = new URL(req.url, PUBLIC_URL).pathname;
  const json = (data) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  };
  if (path === '/payment/rest/register.do') {
    const p = await body(req);
    if (!p.userName || !p.password) return json({ errorCode: '5', errorMessage: 'Accès refusé' });
    if ([...orders.values()].some((o) => o.orderNumber === p.orderNumber))
      return json({ errorCode: '1', errorMessage: 'Numéro de commande déjà utilisé' });
    const orderId = randomUUID();
    orders.set(orderId, { ...p, amount: Number(p.amount), orderStatus: 0 });
    console.log(`register ${p.orderNumber} ${p.amount} millimes`);
    return json({ orderId, formUrl: `${PUBLIC_URL}/pay/${orderId}` });
  }
  if (path === '/payment/rest/getOrderStatusExtended.do') {
    const o = orders.get((await body(req)).orderId);
    if (!o) return json({ errorCode: '6', errorMessage: 'Commande inconnue' });
    return json({
      errorCode: '0', orderNumber: o.orderNumber, orderStatus: o.orderStatus,
      amount: o.amount, currency: o.currency,
      actionCodeDescription: o.orderStatus === 6 ? 'Paiement refusé (simulation)' : '',
    });
  }
  const order = orders.get(path.match(/^\/pay\/([\w-]+)$/)?.[1]);
  if (!order) return res.writeHead(404).end();
  if (req.method === 'POST') {
    const orderId = path.split('/').pop();
    const { result } = await body(req);
    if (order.orderStatus === 0) order.orderStatus = result === '2' ? 2 : 6;
    console.log(`result ${order.orderNumber} -> ${order.orderStatus}`);
    return res.writeHead(303, { Location: `${order.returnUrl}?orderId=${orderId}` }).end();
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(page(order));
}).listen(PORT, () => console.log(`Fausse passerelle ClicToPay : ${PUBLIC_URL} (aucun paiement réel)`));
