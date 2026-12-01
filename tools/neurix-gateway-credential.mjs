/**
 * Creates (or finds) the Neurix credential the engine's HTTP nodes use to call
 * the Cortex component gateway.
 *
 *   node tools/neurix-gateway-credential.mjs [--apply]
 *
 * Credential ids are per INSTANCE. The DSL shipped to dev2 referenced
 * production's id (01be7175-…), which simply does not exist there, and every
 * run died at the first tool node with
 *   `no credentials available on this run (backend did not inject __credentials__)`
 *
 * The secret is the Cortex ORG API key, fetched live from Cortex rather than
 * read from a file, and is never printed or written to disk by this script.
 * It prints the credential id, which is what `NEURIX_GATEWAY_CREDENTIAL_ID`
 * wants.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(repo, '.env'), 'utf8')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
);

const APPLY = process.argv.includes('--apply');
const NEURIX = 'https://api.cortexflow.dev2.iohealth.com';
const NAME = 'Cortex Component Gateway (dev2)';

const neurix = async (method, route, body) => {
  const r = await fetch(`${NEURIX}${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'X-API-Key': env.NEURIX_API_KEY_DEV },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* text */ }
  return { status: r.status, json, text };
};

/* ---- is it already there? ---- */

const listed = await neurix('GET', '/api/credentials?size=500');
if (listed.status !== 200) throw new Error(`list credentials -> ${listed.status} ${listed.text.slice(0, 200)}`);
const existing = (listed.json.content ?? listed.json).find((c) => c.name === NAME);
if (existing) {
  console.log(`already exists: ${existing.id}  (${existing.name})`);
  console.log(`\nNEURIX_GATEWAY_CREDENTIAL_ID=${existing.id}`);
  process.exit(0);
}

if (!APPLY) {
  console.log(`would create credential "${NAME}" (http-header, X-API-Key) on ${NEURIX}`);
  console.log('re-run with --apply');
  process.exit(0);
}

/* ---- the secret: Cortex's org API key, fetched live ---- */

const orgToken = await (async () => {
  const r = await fetch('https://keycloak.cor2-dev2.iohealth.com/auth/realms/jhipster/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: env.CORTEX_DEV_ORG_USERNAME,
      password: env.CORTEX_DEV_ORG_PASSWORD,
    }),
  });
  if (!r.ok) throw new Error(`cortex org login -> ${r.status}`);
  return (await r.json()).access_token;
})();

const apiKey = await (async () => {
  const r = await fetch('https://api.cor2-dev2.iohealth.com/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${orgToken}` },
    body: JSON.stringify({ query: '{ cortexAPISecretKey }' }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors.map((e) => e.message).join(' | '));
  return j.data.cortexAPISecretKey;
})();
console.log(`org API key fetched: ${apiKey.length} chars (not printed)`);

/* ---- create ---- */

// The API's own shape for a header credential: the header NAME is not secret,
// its value is. Tried in order; the first accepted shape wins, and the error
// from each is printed so a rejection is diagnosable rather than silent.
// The API names its own schema when you get it wrong:
//   "unknown field 'x' — expected one of [name, fields, isActive, secret, type]"
// `fields` carries the non-secret half (which header), `secret` the value.
const shapes = [
  { name: NAME, type: 'http-header', isActive: true, fields: { headerName: 'X-API-Key' }, secret: apiKey },
  { name: NAME, type: 'http-header', isActive: true, fields: { headerName: 'X-API-Key' }, secret: { headerValue: apiKey } },
  { name: NAME, type: 'http-header', isActive: true, fields: { headerName: 'X-API-Key', headerValue: apiKey }, secret: apiKey },
];

for (const [i, body] of shapes.entries()) {
  const res = await neurix('POST', '/api/credentials', body);
  if (res.status >= 200 && res.status < 300) {
    const id = res.json?.id;
    console.log(`created credential ${id}  (shape ${i + 1})`);
    console.log(`\nNEURIX_GATEWAY_CREDENTIAL_ID=${id}`);
    process.exit(0);
  }
  // Never echo the body - it holds the key.
  console.log(`  shape ${i + 1} refused: ${res.status} ${String(res.json?.detail ?? res.text).slice(0, 180)}`);
}
console.error('\nno accepted shape; the credential was NOT created');
process.exit(1);
