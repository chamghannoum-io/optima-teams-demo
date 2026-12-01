/**
 * Creates the Neurix credential the engine uses to call OPTIMA's GraphQL
 * gateway directly - no Cortex component gateway in the path.
 *
 *   node tools/neurix-optima-credential.mjs [--apply]
 *
 * Modelled on the existing "optima login" credential on this instance, which
 * is `http-bearer` in `oauth2` mode: Neurix POSTs the JSON body to `tokenUrl`
 * itself and reads `access_token` off the reply, refreshing on `expires_in`.
 *
 * That shape matters for more than convenience: the username and password sit
 * in the credential's SECRET, never in the workflow DSL. The alternative - a
 * login node with the body inline - would put a password in the exported
 * workflow, which is the exact problem the v1 workflow has with its hardcoded
 * X-API-Key.
 *
 * Nothing here prints a secret.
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
const NAME = 'OPTIMA dev login (rcm)';
const TOKEN_URL = 'https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/login';

const api = async (method, route, body) => {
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

const listed = await api('GET', '/api/credentials?size=500');
if (listed.status !== 200) throw new Error(`list -> ${listed.status} ${listed.text.slice(0, 160)}`);
const hit = (listed.json.content ?? listed.json).find((c) => c.name === NAME);
if (hit) {
  console.log(`already exists: ${hit.id}`);
  console.log(`\nNEURIX_OPTIMA_CREDENTIAL_ID=${hit.id}`);
  process.exit(0);
}

if (!env.OPTIMA_RCM_USERNAME || !env.OPTIMA_RCM_PASSWORD) {
  console.error('OPTIMA_RCM_USERNAME / OPTIMA_RCM_PASSWORD are not in .env');
  process.exit(2);
}

if (!APPLY) {
  console.log(`would create "${NAME}"`);
  console.log(`  type      http-bearer (mode oauth2)`);
  console.log(`  tokenUrl  ${TOKEN_URL}`);
  console.log(`  body      {username, password, appType:"Vendor"}  <- stored as the SECRET`);
  console.log('\nre-run with --apply');
  process.exit(0);
}

const fields = {
  mode: 'oauth2',
  tokenUrl: TOKEN_URL,
  bodyType: 'json',
  tokenField: 'access_token',
  expiresInField: 'expires_in',
};
const secretBody = JSON.stringify({
  username: env.OPTIMA_RCM_USERNAME,
  password: env.OPTIMA_RCM_PASSWORD,
  appType: 'Vendor',
});

// The API names its own schema on a bad field, so try the plausible spellings
// and let it tell us. Bodies are never echoed - they carry the password.
// `payload` is the field the API asks for: the JSON body it POSTs to tokenUrl.
const shapes = [
  { name: NAME, type: 'http-bearer', isActive: true, fields: { ...fields, payload: secretBody }, secret: secretBody },
  { name: NAME, type: 'http-bearer', isActive: true, fields, secret: { payload: secretBody } },
];

for (const [i, body] of shapes.entries()) {
  const res = await api('POST', '/api/credentials', body);
  if (res.status >= 200 && res.status < 300) {
    console.log(`created ${res.json?.id}  (shape ${i + 1})`);
    console.log(`\nNEURIX_OPTIMA_CREDENTIAL_ID=${res.json?.id}`);
    process.exit(0);
  }
  console.log(`  shape ${i + 1} refused: ${res.status} ${String(res.json?.detail ?? res.text).slice(0, 200)}`);
}
console.error('\nnot created');
process.exit(1);
