/**
 * A visit is indivisible, and a coder's day is capped in visits as well as bills.
 *
 *   node workflow/visit-rule.test.mjs
 *
 * AA-US-010, and AA-US-007's visit-level section:
 *   "All bills under one visit are assigned to the same coder."
 *   "Both limits apply: up to 250 bill numbers and up to 180 visits per coder,
 *    whichever is reached first. If 150 visits already add up to 250 bills, the
 *    coder receives those 150 visits only."
 *
 * Both rules are about how work is COUNTED, and counting bugs do not throw -
 * they just hand somebody the wrong pile. So each case below asserts the
 * split, not merely that something was assigned.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(p, 'utf8');

/** Run distribute.js over hand-built assignments, as the workflow would. */
function distribute({ assignments, members, dailyLimit, visitLimit, memberVisitCaps }) {
  const out = {
    'Match Groups': [{ json: { assignments, userIds: members, unmatched: [] } }],
    'Step 2 - Assigned Counts': [{ json: { data: { usersWorkTypeAssignedCounts: [] } } }],
    'Step 3 - Capacities': [{ json: { data: { effectiveAssignmentSettings: [] } } }],
    extractInfo: [{ json: { dryRun: true } }],
  };
  const mk = (n) => ({ first: () => out[n]?.[0], all: () => out[n] ?? [] });
  return new Function('$', '$input', 'ctx', read(path.join(here, 'distribute.js')))(
    mk, mk('Step 3 - Capacities'), {},
  ).map((r) => r.json);
}

/** One bill on a visit, carrying the capacity rules the matcher would attach. */
const bill = (id, visitId, { dailyLimit, visitLimit, members, memberVisitCaps }) => ({
  id,
  visitId,
  workItemType: 'CLAIM_VALIDATION',
  teamId: '1',
  groupId: '10',
  groupName: 'Coding',
  groupMembers: members,
  groupRoster: members.length,
  groupFallbacks: [],
  uniformCapacity: memberVisitCaps ? false : true,
  capacityRules: [{ family: 'CLAIM', limit: dailyLimit, visitLimit: visitLimit ?? null, allowExceed: false }],
  memberCaps: Object.fromEntries(members.map((m) => [m, null])),
  memberVisitCaps: memberVisitCaps ?? Object.fromEntries(members.map((m) => [m, null])),
});

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

const whoHas = (batches, id) =>
  batches.find((b) => (b.workItemIds ?? []).includes(id))?.assigneeId ?? null;

/* ── 1. a visit is never split ─────────────────────────────────────────── */

check('every bill of one visit goes to the same coder', () => {
  const cfg = { dailyLimit: 10, members: ['A', 'B'] };
  // Two visits, three bills each, interleaved so a naive least-loaded pass
  // would alternate between the two coders on every single bill.
  const assignments = [
    bill('v1-b1', 'V1', cfg), bill('v2-b1', 'V2', cfg),
    bill('v1-b2', 'V1', cfg), bill('v2-b2', 'V2', cfg),
    bill('v1-b3', 'V1', cfg), bill('v2-b3', 'V2', cfg),
  ];
  const batches = distribute({ assignments, ...cfg });
  const v1 = ['v1-b1', 'v1-b2', 'v1-b3'].map((id) => whoHas(batches, id));
  const v2 = ['v2-b1', 'v2-b2', 'v2-b3'].map((id) => whoHas(batches, id));
  assert.equal(new Set(v1).size, 1, `visit V1 split across ${JSON.stringify(v1)}`);
  assert.equal(new Set(v2).size, 1, `visit V2 split across ${JSON.stringify(v2)}`);
  // And the two visits still went to different coders - stickiness must not
  // collapse everything onto one person.
  assert.notEqual(v1[0], v2[0]);
});

check('a visit stays whole even when it crosses the bill limit', () => {
  // Limit 2 bills, one visit of 3. Finishing the visit matters more.
  const cfg = { dailyLimit: 2, members: ['A', 'B'] };
  const assignments = ['b1', 'b2', 'b3'].map((id) => bill(id, 'V1', cfg));
  const batches = distribute({ assignments, ...cfg });
  const owners = ['b1', 'b2', 'b3'].map((id) => whoHas(batches, id));
  assert.equal(new Set(owners.filter(Boolean)).size, 1, `visit split: ${JSON.stringify(owners)}`);
  assert.ok(owners.every(Boolean), 'no bill of the visit may be left unplaced');
});

/* ── 2. the visit limit, alongside the bill limit ──────────────────────── */

check('a coder stops at the visit limit even with bills to spare', () => {
  // Bill limit 100 (never reached), visit limit 2, three single-bill visits.
  const cfg = { dailyLimit: 100, visitLimit: 2, members: ['A'] };
  const assignments = [
    bill('b1', 'V1', cfg), bill('b2', 'V2', cfg), bill('b3', 'V3', cfg),
  ];
  const batches = distribute({ assignments, ...cfg });
  const placed = batches.flatMap((b) => b.workItemIds ?? []);
  assert.equal(placed.length, 2, `expected 2 visits placed, got ${JSON.stringify(placed)}`);
  assert.equal(batches[0].overflowCount, 1);
});

check('bills on an already-open visit do not cost another visit', () => {
  // Visit limit 1. One visit, three bills: all three must land.
  const cfg = { dailyLimit: 100, visitLimit: 1, members: ['A'] };
  const assignments = ['b1', 'b2', 'b3'].map((id) => bill(id, 'V1', cfg));
  const batches = distribute({ assignments, ...cfg });
  assert.equal(batches.flatMap((b) => b.workItemIds ?? []).length, 3);
});

check('whichever limit is reached first wins', () => {
  // The story's own example in miniature: the bill limit bites before the
  // visit limit, so the coder takes fewer visits than their visit cap allows.
  const cfg = { dailyLimit: 2, visitLimit: 10, members: ['A'] };
  const assignments = [
    bill('b1', 'V1', cfg), bill('b2', 'V2', cfg), bill('b3', 'V3', cfg),
  ];
  const batches = distribute({ assignments, ...cfg });
  assert.equal(batches.flatMap((b) => b.workItemIds ?? []).length, 2);
});

check('a per-member visit limit overrides the team one', () => {
  const cfg = {
    dailyLimit: 100, visitLimit: 10, members: ['A'],
    memberVisitCaps: { A: 1 },
  };
  const assignments = [bill('b1', 'V1', cfg), bill('b2', 'V2', cfg)];
  const batches = distribute({ assignments, ...cfg });
  assert.equal(batches.flatMap((b) => b.workItemIds ?? []).length, 1);
});

/* ── 3. nothing regressed for work without visits ──────────────────────── */

check('items with no visit id still spread by load', () => {
  const cfg = { dailyLimit: 10, members: ['A', 'B'] };
  const assignments = ['b1', 'b2', 'b3', 'b4'].map((id) => bill(id, null, cfg));
  const batches = distribute({ assignments, ...cfg });
  const counts = batches.map((b) => (b.workItemIds ?? []).length).sort();
  assert.deepEqual(counts, [2, 2], `expected an even split, got ${JSON.stringify(counts)}`);
});

console.log(`\n${passed} passed, 0 failed`);
