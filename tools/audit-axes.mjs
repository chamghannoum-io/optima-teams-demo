/**
 * Can the engine actually route on every axis the registry offers?
 *
 *   python tools/dev-login.py && node tools/audit-axes.mjs
 *
 * Reading the source to answer this is how the high-cost bug survived: the
 * registry named the axis, the UI offered it, the database stored the clause,
 * and the value never reached the matcher. So this EXECUTES the real
 * match-groups.js once per axis against dev's real queue - a clause that
 * should match, and one that should not. An axis that cannot route fails both.
 *
 * Read-only; nothing is written to dev.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = path.join(repo, 'standalone', 'workflow');
const nxDir = path.join(wfDir, 'neurix');
const read = (p) => fs.readFileSync(p, 'utf8');
const token = read('/tmp/tok_rcm').trim();

const send = async (query, variables) => {
  const r = await fetch('https://api.opt-dev.iohealth.com/gateway/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors[0].message);
  return j.data;
};

const queue = await send(
  `mutation A($input: UnassignedEntitiesInput!) {
     assignmentUnassignedEntities(input: $input) {
       branchId facilityId workItemType
       workItems { id claimStatus department encounterType insurancePayer insuranceReceiver
                   insurancePolicyGroupCode net network priority startDate visitId } } }`,
  { input: { fromDate: '2024-12-01', toDate: '2027-12-31' } },
);
const reg = await send(
  `{ allocationDimensions { code offered level valueType } }`, {},
);

const groups = queue.assignmentUnassignedEntities;
const items = groups.flatMap((g) => g.workItems.map((w) => ({ ...w, ...g })));
if (!items.length) {
  console.error('dev queue is empty - nothing to audit against');
  process.exit(2);
}
const sample = items[0];
const total = items.length;

/** The value on a real work item for each axis, where the data has one. */
const valueFor = {
  FACILITY: sample.facilityId,
  WORK_ITEM_TYPE: groups[0].workItemType,
  ENCOUNTER_TYPE: 'OP',
  DEPARTMENT: sample.department,
  PAYER: sample.insurancePayer,
  CLAIM_STATUS: sample.claimStatus,
  NET: sample.net,
  POLICY_GROUP: sample.insurancePolicyGroupCode,
  NETWORK: sample.network,
  RECEIVER: sample.insuranceReceiver,
};

const runMatch = (criteria) => {
  const team = {
    id: '99', name: 'AXIS-PROBE', active: true, branchIds: [], criteria: [],
    groups: [{ id: '990', name: 'probe', active: true, memberIds: ['1109'], criteria }],
    members: [{ userId: '1109', unavailableToday: false }],
  };
  const out = {};
  const mk = (n) => ({ first: () => out[n]?.[0], all: () => out[n] ?? [] });
  const exec = (f, up) => new Function('$', '$input', 'ctx', read(f))(mk, mk(up), {});
  out.Webhook = [{ json: { body: {}, headers: {} } }];
  out.extractInfo = exec(path.join(nxDir, 'extract-info.js'), 'Webhook');
  out['Step 0 - Unassigned Items'] = [{ json: { data: queue } }];
  out['Rank Items'] = exec(path.join(nxDir, 'rank-items.js'), 'Step 0 - Unassigned Items');
  out['Step 1 - Get Teams'] = [{ json: { data: { optimaTeams: [team], allocationDimensions: reg.allocationDimensions } } }];
  out['Match Groups'] = exec(path.join(wfDir, 'match-groups.js'), 'Step 1 - Get Teams');
  return (out['Match Groups'][0].json.assignments ?? []).length;
};

const clause = (dimension, operator, values) => [{ dimension, operator, values: values.map(String), locked: false }];

console.log(`auditing ${reg.allocationDimensions.length} axes against ${total} real work item(s)\n`);
let routable = 0, unprovable = 0;

for (const d of reg.allocationDimensions) {
  const v = valueFor[d.code];
  const flag = `offered=${String(d.offered).padEnd(5)} level=${String(d.level).padEnd(5)}`;

  if (v === null || v === undefined) {
    // No value on this data. An IN clause must still REJECT (a positive claim
    // needs evidence) - which proves the axis is wired, just not matchable here.
    const hit = runMatch(clause(d.code, 'IN', ['anything']));
    const ok = hit === 0;
    unprovable += 1;
    console.log(`${ok ? '~   ' : 'GAP '}${d.code.padEnd(15)} ${flag} no value on dev data; IN correctly rejects=${ok}`);
    continue;
  }

  const [posOp, posVal, negVal] =
    d.code === 'NET'
      ? ['GREATER_THAN_OR_EQUAL', [Number(v)], [Number(v) + 1000]]
      : ['IN', [v], ['ZZ-NO-SUCH-VALUE']];

  const matched = runMatch(clause(d.code, posOp, posVal));
  const rejected = runMatch(clause(d.code, posOp, negVal));
  const ok = matched === total && rejected === 0;
  if (ok) routable += 1;
  console.log(
    `${ok ? 'ok  ' : 'GAP '}${d.code.padEnd(15)} ${flag} match=${matched}/${total} reject=${rejected}/0   (${posOp} ${JSON.stringify(posVal)})`,
  );
}

console.log(`\n${routable} axis/axes proven routable, ${unprovable} unprovable on this data`);
