/**
 * Deploys the built .cortex.json workflows to a Neurix instance over HTTP.
 *
 *   node workflow/neurix/deploy-neurix.mjs [--dev|--prod] [--engine|--nightly] [--dry]
 *
 * The MCP server is the nicer route and is often down (it answers 401 on
 * registration when a session has expired); the REST API behind it does not
 * depend on that session at all, so this script exists to stop a dead MCP
 * from reading as "the engine cannot be deployed".
 *
 * Updates in place when a workflow of the same name already exists, so a URL
 * that has been handed out keeps working. Nothing here prints a key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..', '..');
const outDir = path.join(repo, 'docs', 'neurix');

/** Reads .env without exporting it: an export leaks PRODUCTION values into child processes. */
const env = (() => {
  const file = path.join(repo, '.env');
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
})();

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const prod = has('--prod');

/**
 * The REST API answers on the api.* host on dev and on the bare host in
 * production; NEURIX_URL_DEV points at the UI, which proxies it. Normalised
 * here so neither spelling in .env changes the result.
 */
const base = (prod ? env.NEURIX_URL : env.NEURIX_URL_DEV || env.NEURIX_URL)?.replace(/\/+$/, '');
const key = prod ? env.NEURIX_API_KEY : env.NEURIX_API_KEY_DEV || env.NEURIX_API_KEY;
if (!base) throw new Error('no Neurix URL in .env');
if (!key) throw new Error('no Neurix API key in .env');

const api = async (method, route, body) => {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      // X-API-Key ALONE. Sending Authorization: Bearer beside it is a 401:
      // the server prefers the bearer, fails to validate the API key as one,
      // and answers "your session may have expired" - which reads as a dead
      // instance rather than as a header this caller should not have sent.
      // The key is read straight from .env and is never logged or written.
      'content-type': 'application/json',
      'X-API-Key': key,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* a non-JSON body is reported as text below */
  }
  if (!res.ok) {
    throw new Error(`${method} ${route} -> ${res.status} ${text.slice(0, 400)}`);
  }
  return json;
};

/**
 * Where a NEW workflow lands. A POST with no workspace goes to whatever the
 * key's default happens to be - which once put this engine in a client's
 * workspace - so it is named explicitly and moved if the server ignores it.
 */
const workspaceId = env.NEURIX_WORKSPACE_ID || null;

const pick = () => {
  const want = [];
  if (has('--engine') || !has('--nightly')) want.push('RCM Auto-Allocate v2 - Engine.cortex.json');
  if (has('--nightly') || !has('--engine')) want.push('RCM Auto-Allocate v2 - Nightly.cortex.json');
  return want.filter((f) => fs.existsSync(path.join(outDir, f)));
};

console.log(`instance: ${base}${prod ? '  (PRODUCTION)' : ''}`);

/**
 * Every workspace, not just the key's own.
 *
 * `GET /api/workflows` with no scope returns ONLY the key's default workspace
 * - it looks like the whole instance and is not. The engine was moved to
 * Default Workspace, so an unscoped listing missed it, reported "would
 * create", and the create then failed on `Webhook path ... is already in use
 * by another workflow in a different workspace`. That error is the only thing
 * that gives the omission away, so the scan is explicit instead.
 *
 * `?workspace=<id>` is the parameter that scopes it; `?workspaceSlug=` is
 * accepted and silently ignored.
 */
const page = (r) => (Array.isArray(r) ? r : (r?.content ?? r?.items ?? r?.data ?? []));
const workspaces = page(await api('GET', '/api/workspaces?size=200'));
const existing = [];
for (const ws of workspaces) {
  for (const wf of page(await api('GET', `/api/workflows?size=1000&workspace=${ws.id}`))) {
    existing.push({ ...wf, workspaceSlug: ws.slug });
  }
}
console.log(`${existing.length} workflow(s) across ${workspaces.length} workspace(s)`);

for (const file of pick()) {
  const doc = JSON.parse(fs.readFileSync(path.join(outDir, file), 'utf8'));
  const hit = existing.find((w) => w.name === doc.name);
  const payload = {
    name: doc.name,
    description: doc.description,
    triggerType: doc.triggerType,
    tags: doc.tags ?? [],
    dsl: doc.dsl,
    ...(hit || !workspaceId ? {} : { workspaceId }),
  };
  if (has('--dry')) {
    const where = hit ? `update ${hit.id} in ${hit.workspaceSlug}` : 'create';
    console.log(`  would ${where}: ${doc.name} (${doc.dsl.nodes.length} nodes)`);
    continue;
  }
  const saved = hit
    ? await api('PUT', `/api/workflows/${hit.id}`, payload)
    : await api('POST', '/api/workflows', payload);
  const id = saved?.id ?? hit?.id;
  console.log(
    `  ${hit ? 'updated' : 'created'}  ${doc.name}  id=${id}  nodes=${doc.dsl.nodes.length}` +
      (hit ? `  workspace=${hit.workspaceSlug}` : ''),
  );

  // The create may have ignored workspaceId. Check, and move it if so, rather
  // than leaving the engine sitting in whatever workspace the key defaults to.
  if (!hit && workspaceId && saved?.workspaceId && saved.workspaceId !== workspaceId) {
    await api('POST', `/api/workflows/${id}/move`, { workspaceId });
    console.log(`            moved to workspace ${workspaceId}`);
  }
}
