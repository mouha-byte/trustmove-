// Chargé avant le backend pendant les tests : toute requête vers Internet
// (Brevo, OneSignal, géolocalisation…) est détournée vers TEST_SINK_PORT.
// Aucun e-mail, aucune notification et aucun paiement réel ne peut partir.
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const port = Number(process.env.TEST_SINK_PORT);
const isLocal = (host) => /^(localhost|127\.0\.0\.1|\[?::1\]?)$/.test(host);
const realRequest = http.request;

const redirected = (secure) => function request(input, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  const from = typeof input === 'string' || input instanceof URL ? new URL(input) : null;
  const opts = from
    ? { hostname: from.hostname, port: from.port, path: from.pathname + from.search, ...options }
    : { ...input };
  const host = opts.hostname ?? String(opts.host ?? 'localhost').split(':')[0];
  if (isLocal(host) && !secure) return realRequest.call(http, opts, callback);
  const { agent, agents, protocol, host: _h, servername, ...rest } = opts;
  return realRequest.call(http, { ...rest, hostname: '127.0.0.1', port, headers: { ...opts.headers, 'x-real-host': host } }, callback);
};
http.request = redirected(false);
https.request = redirected(true);
http.get = (...a) => { const r = http.request(...a); r.end(); return r; };
https.get = (...a) => { const r = https.request(...a); r.end(); return r; };
syncBuiltinESMExports();

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (isLocal(url.hostname)) return realFetch(input, init);
  return realFetch(`http://127.0.0.1:${port}${url.pathname}`, {
    method: init?.method ?? 'GET', body: init?.body, headers: { 'x-real-host': url.hostname },
  });
};
