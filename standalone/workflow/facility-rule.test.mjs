/**
 * Own facility first, then spare capacity for other facilities.
 *
 *   node workflow/facility-rule.test.mjs
 *
 * AA-US-007, and the same rule in 010, 012 and 013:
 *   "A member receives work from their own facility first. Only when their own
 *    facility has no more eligible work is spare capacity used for other
 *    facilities."
 *
 * This is a PRECEDENCE, not a tie-break: a member from the item's own facility
 * takes it even when somebody elsewhere is less loaded. So every case below
 * puts the other member at an advantage on load and asserts they still lose.
 *
 * Runs the real match-groups.js and distribute.js together, because the rule is
 * split across them - the matcher resolves who owns the facility (it has the
 * FACILITY aliases), the distributor applies the precedence.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(p, 'utf8');

const F1 = 'DHA-F-0046775'; // Saudi German Hospital
const F2 = 'MOH-F-1000464'; // SGH Ajman

/** A team whose single group holds both members, so only facility separates them. */
const teamWith = (members, { dailyLimit = 10 } = {}) => ({
  id: '1',
  name: 'Coding',
  active: true,
  branchIds: [],
  dailyLimit,
  allowExceedCapacity: false,
  criteria: [],
  groups: [{
    id: '10', name: 'All', active: true,
    memberIds: members.map((m) => m.userId),
    criteria: [],
  }],
  members: members.map((m) => ({
    userId: m.userId,
    unavailableToday: false,
    user: { defaultBranch: { healthLicense: m.own }, branches: [{ healthLicense: m.own }] },
  })),
});

const items = (n, facilityId) =>
  Array.from({ length: n }, (_, i) => ({
    id: `b${i + 1}`,
    workItemType: 'CLAIM_VALIDATION',
    branchId: '3',
    facilityId,
    visitId: `V${i + 1}`,
    department: null, payer: null, claimStatus: null,
    encounterType: null, net: null, policyGroup: null, network: null, receiver: null,
    priority: null, ageDays: i, rank: 100 - i,
  }));

/** Rank → Match → Distribute, with the queue handed in already ranked. */
function run({ team, queue, assignedBy = {} }) {
  const out = {
    'Rank Items': [{ json: { items: queue, branchIds: ['3'] } }],
    'Step 1 - Get Teams': [{ json: { data: { optimaTeams: [team] } } }],
    'Step 2 - Assigned Counts': [{
      json: { data: { usersWorkTypeAssignedCounts: Object.entries(assignedBy).map(
        ([userId, assigned]) => ({ userId, assigned, workItemType: 'CLAIM_VALIDATION' }),
      ) } },
    }],
    'Step 3 - Capacities': [{ json: { data: { effectiveAssignmentSettings: [] } } }],
    extractInfo: [{ json: { dryRun: true } }],
  };
  const mk = (n) => ({ first: () => out[n]?.[0], all: () => out[n] ?? [] });
  const exec = (f, up) => new Function('$', '$input', 'ctx', read(path.join(here, f)))(mk, mk(up), {});
  out['Match Groups'] = exec('match-groups.js', 'Step 1 - Get Teams');
  const batches = exec('distribute.js', 'Step 3 - Capacities').map((r) => r.json);
  return { matched: out['Match Groups'][0].json, batches };
}

const countFor = (batches, uid) =>
  (batches.find((b) => String(b.assigneeId) === uid)?.workItemIds ?? []).length;

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

/* ── the matcher half ──────────────────────────────────────────────────── */

check('the matcher names only the members whose own facility it is', () => {
  const team = teamWith([{ userId: 'A', own: F1 }, { userId: 'B', own: F2 }]);
  const { matched } = run({ team, queue: items(1, F1) });
  assert.deepEqual(matched.assignments[0].ownFacilityMembers, ['A']);
});

check('a facility alias still counts as the member\'s own', () => {
  // The work item carries the health licence; a team's rule may hold the old
  // three-letter site code. Both normalise onto the same facility.
  const team = teamWith([{ userId: 'A', own: 'DXB' }, { userId: 'B', own: F2 }]);
  const { matched } = run({ team, queue: items(1, F1) });
  assert.deepEqual(matched.assignments[0].ownFacilityMembers, ['A'],
    'DXB and DHA-F-0046775 are the same facility');
});

/* ── the precedence ────────────────────────────────────────────────────── */

check('own facility wins even when the other member is less loaded', () => {
  const team = teamWith([{ userId: 'A', own: F1 }, { userId: 'B', own: F2 }]);
  // B starts empty, A already carries 5. Least-loaded alone would pick B.
  const { batches } = run({ team, queue: items(1, F1), assignedBy: { A: 5, B: 0 } });
  assert.equal(countFor(batches, 'A'), 1, 'the item should go to its own facility');
  assert.equal(countFor(batches, 'B'), 0);
});

check('spare capacity goes to another facility once the owner is full', () => {
  const team = teamWith([{ userId: 'A', own: F1 }, { userId: 'B', own: F2 }], { dailyLimit: 2 });
  const { batches } = run({ team, queue: items(5, F1) });
  // A takes their 2, then B takes 2 rather than the work being left unplaced.
  // The fifth exceeds both limits and overflows - spare capacity is spare, not
  // unlimited.
  assert.equal(countFor(batches, 'A'), 2, 'the owner fills first');
  assert.equal(countFor(batches, 'B'), 2, 'then spare capacity elsewhere');
  assert.equal(batches[0].crossFacilityCount, 2, 'the two that crossed should be reported');
  assert.equal(batches[0].overflowCount, 1);
});

check('nobody owning the facility means ordinary least-loaded', () => {
  const team = teamWith([{ userId: 'A', own: F2 }, { userId: 'B', own: F2 }]);
  const { batches } = run({ team, queue: items(4, F1) });
  assert.deepEqual([countFor(batches, 'A'), countFor(batches, 'B')].sort(), [2, 2]);
});

check('a member with no facility recorded never blocks the work', () => {
  const team = teamWith([{ userId: 'A', own: null }, { userId: 'B', own: null }]);
  const { matched, batches } = run({ team, queue: items(2, F1) });
  assert.deepEqual(matched.assignments[0].ownFacilityMembers, []);
  assert.equal(batches.reduce((n, b) => n + b.workItemIds.length, 0), 2);
});

console.log(`\n${passed} passed, 0 failed`);
