/**
 * Calls each v2 component through the Cortex gateway, the way the engine will.
 *
 *   node tools/cortex-verify-components.mjs
 *
 * Read tools only. T-0005 is `assignWorkItems` and is never called here.
 *
 * The gateway takes X-API-Key ALONE - adding Authorization: Bearer makes it
 * answer 401 "your session may have expired", which looks like a dead instance
 * rather than a header that should not have been sent.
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

const GATEWAY = 'https://api.cor2-dev2.iohealth.com/cortex-component-gateway/api/tool';

/** The org account's key, fetched fresh so this needs nothing cached. */
const orgToken = await (async () => {
  const r = await fetch('https://keycloak.cor2-dev2.iohealth.com/auth/realms/jhipster/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: env.CORTEX_DEV_ORG_USERNAME,
      password: env.CORTEX_DEV_ORG_PASSWORD,
    }),
  });
  if (!r.ok) throw new Error(`cortex org login failed: ${r.status}`);
  return (await r.json()).access_token;
})();

const key = await (async () => {
  const r = await fetch('https://api.cor2-dev2.iohealth.com/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${orgToken}` },
    body: JSON.stringify({ query: '{ cortexAPISecretKey }' }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors.map((e) => e.message).join(' | '));
  return j.data.cortexAPISecretKey;
})();
console.log(`org API key: ${key.length} chars (not printed)\n`);

const call = async (code, body) => {
  const r = await fetch(`${GATEWAY}/${code}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-API-Key': key },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let j = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: r.status, j, text };
};

const CASES = [
  ['T-0002B', {}, (d) => `${d.allocationDimensions?.length} dimensions`],
  [
    'T-0002',
    { filter: { active: true }, availableOnly: true },
    (d) => {
      const ts = d.optimaTeams ?? [];
      const withCriteria = ts.filter((t) => (t.criteria ?? []).length).length;
      return `${ts.length} teams, ${withCriteria} with criteria`;
    },
  ],
  [
    'T-0001',
    { input: { fromDate: '2024-12-01', toDate: '2027-12-31' } },
    (d) => {
      const gs = d.assignmentUnassignedEntities ?? [];
      return `${gs.length} group(s), ${gs.reduce((n, g) => n + (g.workItems?.length ?? 0), 0)} item(s)`;
    },
  ],
  [
    'T-0003',
    { userIds: ['1109'], workItemTypes: ['CLAIM_VALIDATION'], fromDate: '2026-12-01T00:00:00Z', toDate: '2026-12-02T00:00:00Z' },
    (d) => `${d.usersWorkTypeAssignedCounts?.length} row(s)`,
  ],
  ['T-0004', { teamId: null, userIds: [1109] }, (d) => `${d.effectiveAssignmentSettings?.length} row(s)`],
];

let ok = 0;
for (const [code, body, summarise] of CASES) {
  const { status, j, text } = await call(code, body);
  if (status !== 200) {
    console.log(`FAIL ${code.padEnd(8)} ${status}  ${text.slice(0, 160).replace(/\s+/g, ' ')}`);
    continue;
  }
  if (j?.errors) {
    console.log(`FAIL ${code.padEnd(8)} 200 but GraphQL errors: ${JSON.stringify(j.errors).slice(0, 180)}`);
    continue;
  }
  const data = j?.data ?? j;
  console.log(`ok   ${code.padEnd(8)} ${summarise(data)}`);
  ok += 1;
}
console.log(`\n${ok}/${CASES.length} read components answered through the gateway`);
console.log('T-0005 (assignWorkItems) deliberately not called - it writes.');
