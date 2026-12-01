/**
 * Builds a team on io-optima-dev whose clauses route the work that is actually
 * sitting in dev's queue, so the v2 engine can be run end to end there.
 *
 *   node tools/seed-dev-e2e-team.mjs            # show the plan, write nothing
 *   node tools/seed-dev-e2e-team.mjs --apply
 *   node tools/seed-dev-e2e-team.mjs --delete   # remove it again
 *
 * Dev's queue is small but real: 5 CLAIM_VALIDATION items, branch 3, facility
 * DHA-F-0046775, all OP / Internal Medicine / TPA002 / OPEN / net 150, and all
 * five carry `department`. The two teams that exist there carry no criteria at
 * all, so nothing can match - which is the only reason the engine looked
 * untestable on dev.
 *
 * The clauses below are derived from the queue at run time rather than
 * hardcoded, so this still builds a matching team if dev's data changes.
 */
import fs from 'node:fs';

const TOKEN_FILE = '/tmp/tok_rcm';
const URL_ = 'https://api.opt-dev.iohealth.com/gateway/graphql';
const TEAM_NAME = 'ZZ-V2-E2E';

const APPLY = process.argv.includes('--apply');
const DELETE = process.argv.includes('--delete');

const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
const send = async (query, variables) => {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors.map((e) => e.message).join(' | ').slice(0, 300));
  return j.data;
};

/* ---- what is actually in the queue ---- */

const queue = await send(
  `mutation A($input: UnassignedEntitiesInput!) {
    assignmentUnassignedEntities(input: $input) {
      branchId facilityId workItemType
      workItems { id department encounterType insurancePayer claimStatus net }
    }
  }`,
  { input: { fromDate: '2024-12-01', toDate: '2027-12-31' } },
);

const items = queue.assignmentUnassignedEntities.flatMap((g) =>
  (g.workItems ?? []).map((w) => ({
    ...w,
    branchId: g.branchId,
    facilityId: g.facilityId,
    workItemType: g.workItemType,
  })),
);
if (!items.length) {
  console.error('dev queue is empty over the widest window - nothing to build a team against');
  process.exit(2);
}
const uniq = (k) => [...new Set(items.map((x) => x[k]).filter((v) => v != null))].map(String);

console.log(`dev queue: ${items.length} item(s)`);
for (const k of ['branchId', 'facilityId', 'workItemType', 'department', 'encounterType', 'insurancePayer', 'claimStatus']) {
  console.log(`  ${k.padEnd(15)} ${JSON.stringify(uniq(k))}`);
}

/* ---- the existing team, if any ---- */

const existing = await send(
  `query($filter: OptimaTeamFilterInput){ optimaTeams(filter: $filter){ id name } }`,
  { filter: { name: TEAM_NAME } },
);
const hit = (existing.optimaTeams ?? []).find((t) => t.name === TEAM_NAME);

if (DELETE) {
  if (!hit) {
    console.log(`\n${TEAM_NAME} does not exist; nothing to delete`);
    process.exit(0);
  }
  if (!APPLY) {
    console.log(`\nwould delete team ${hit.id} (${TEAM_NAME}) - re-run with --apply`);
    process.exit(0);
  }
  await send(`mutation($id: ID!){ optimaTeamDelete(id: $id) }`, { id: hit.id });
  console.log(`\ndeleted team ${hit.id} (${TEAM_NAME})`);
  process.exit(0);
}

/* ---- members ---- */

// `users` returns a Relay connection and its ids are base64 (`User:1109`);
// a team's memberIds are raw. Decode rather than strip a prefix that is not
// in the string: the prefix is inside the base64, not in front of it.
const users = await send(
  `query($filter: UserFilterInput){ users(filter: $filter, first: 10){ edges { node { id fullName isActive } } } }`,
  { filter: { isActive: true } },
).catch(async () => send(`query{ users(first: 10){ edges { node { id fullName isActive } } } }`, {}));

const rawId = (gid) => {
  const decoded = Buffer.from(String(gid), 'base64').toString('utf8');
  const m = /^User:(\d+)$/.exec(decoded);
  return m ? m[1] : String(gid);
};
const memberIds = (users?.users?.edges ?? [])
  .map((e) => e.node)
  .filter((n) => n.isActive !== false)
  .slice(0, 2)
  .map((n) => rawId(n.id));
if (memberIds.length < 2) {
  console.error('\nneed two active RCM users to exercise the fallback path');
  process.exit(2);
}

/* ---- the team ---- */

/**
 * One team, two groups, deliberately tight capacity.
 *
 * Dev has exactly 5 unassigned work items and there is no way to make more:
 * `assignWorkItems` has no inverse, and `reassignWorkItems.newAssigneeId` is
 * `String!`, so nothing returns to the unassigned pool. A committing run
 * therefore spends the entire dataset once. This shape is chosen so that the
 * single run it buys exercises as much of v2 as five identical items can:
 *
 *   narrowest-wins   the specific group outscores the catch-all, so every
 *                    item is offered to it FIRST
 *   capacity ceiling dailyLimit 2 per member, so the narrow group fills
 *   group fallback   the rest fall through to the catch-all group
 *   overflow         total capacity is 4 against 5 items, so one is left and
 *                    reported rather than silently dropped
 *
 * Expected: assigned 4, overflow 1, fallback used on 3.
 */
const input = {
  name: TEAM_NAME,
  description: "Probe team: clauses derived from dev's own queue, capacity set to force fallback and overflow.",
  active: true,
  criteria: [
    // FACILITY matches on the work item's `facilityId`, NOT its branchId -
    // the registry sources its PICKER from BRANCH, which made branchId look
    // right. A clause of ["3"] rejected every item.
    { dimension: 'FACILITY', operator: 'IN', values: uniq('facilityId'), locked: false },
    { dimension: 'WORK_ITEM_TYPE', operator: 'IN', values: uniq('workItemType'), locked: false },
    { dimension: 'ENCOUNTER_TYPE', operator: 'IN', values: uniq('encounterType'), locked: false },
  ],
  groups: [
    {
      // Narrower: two clauses on top of the team's three.
      name: 'Payer TPA',
      active: true,
      memberIds: [memberIds[0]],
      criteria: [
        { dimension: 'PAYER', operator: 'IN', values: uniq('insurancePayer'), locked: false },
        { dimension: 'CLAIM_STATUS', operator: 'IN', values: uniq('claimStatus'), locked: false },
      ],
    },
    {
      // Broader: accepts the same work on the team's clauses alone, so it is
      // a legitimate second tier rather than a group that never matches.
      name: 'Catch all',
      active: true,
      memberIds: memberIds.slice(1),
      criteria: [{ dimension: 'PAYER', operator: 'ANY', values: [], locked: false }],
    },
  ],
  users: memberIds,
  // 2 per member x 2 members = 4, against 5 items. One must overflow.
  dailyLimit: 2,
  equalShare: false,
  // Off on purpose: with this on, nothing would ever overflow and the
  // overflow path would stay untested.
  allowExceedCapacity: false,
};

console.log(`\nmembers: ${memberIds.join(', ')}   dailyLimit ${input.dailyLimit}/member`);
console.log('team criteria : ' + input.criteria.map((c) => `${c.dimension} ${c.operator} [${c.values}]`).join('  |  '));
for (const g of input.groups) {
  console.log(
    `group "${g.name}" members=[${g.memberIds}] : ` +
      g.criteria.map((c) => `${c.dimension} ${c.operator} [${c.values}]`).join('  |  '),
  );
}

if (!APPLY) {
  console.log(`\nwould ${hit ? `REPLACE team ${hit.id}` : 'create'} ${TEAM_NAME} - re-run with --apply`);
  process.exit(0);
}
if (hit) {
  await send(`mutation($id: ID!){ optimaTeamDelete(id: $id) }`, { id: hit.id });
  console.log(`\nremoved the previous ${TEAM_NAME} (${hit.id})`);
}
const made = await send(
  `mutation($input: OptimaTeamInput!){ optimaTeamCreate(input: $input){ id name capacity groups { id name } } }`,
  { input },
);
const t = made.optimaTeamCreate;
console.log(`\ncreated team ${t.id} ${t.name}  capacity=${t.capacity}  groups=${t.groups.map((g) => g.id).join(',')}`);
