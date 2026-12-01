/**
 * Unfinished work carries forward, and does NOT eat into the next day's limit.
 *
 *   node workflow/carry-forward.test.mjs
 *
 * AA-US-012 and AA-US-013:
 *   "Unfinished claims stay with the same officer and are added on top of the
 *    next day's allocation (e.g. 500 new + 100 unfinished = 600)."
 *
 * Nothing implements this, and nothing needs to - it falls out of two choices
 * that are easy to undo by accident, which is the only reason this file exists:
 *
 *   1. An item already assigned is not returned by T-0001 at all, so it is
 *      never re-allocated and simply stays with its member.
 *   2. The load a member is measured against comes from T-0003 over a window of
 *      TODAY only (`countsFrom`/`countsTo` in extract-info.js), and the backing
 *      query filters on `assignment.assignedAt`. Yesterday's assignments fall
 *      outside it, so they do not consume today's capacity.
 *
 * Widen that window to a week and every member would start the day apparently
 * full. These assertions are what would catch that.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(p, 'utf8');

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

/* ── 1. the window extract-info asks for ───────────────────────────────── */

const cfg = (() => {
  const out = { Webhook: [{ json: { body: {}, headers: {} } }] };
  const mk = (n) => ({ first: () => out[n]?.[0], all: () => out[n] ?? [] });
  return new Function('$', '$input', 'ctx', read(path.join(here, 'neurix/extract-info.js')))(
    mk, mk('Webhook'), {},
  )[0].json;
})();

check('the load window is today only, not a backlog', () => {
  const from = new Date(`${cfg.countsFrom}T00:00:00Z`);
  const to = new Date(`${cfg.countsTo}T00:00:00Z`);
  const days = Math.round((to - from) / 86400000);
  assert.equal(days, 1, `the counts window spans ${days} day(s); yesterday's work would count`);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(cfg.countsFrom, today, 'the window must start today');
});

/* ── 2. what the distributor does with it ──────────────────────────────── */

function distribute({ assignments, members, dailyLimit, assignedBy = {} }) {
  const out = {
    'Match Groups': [{ json: { assignments, userIds: members, unmatched: [] } }],
    'Step 2 - Assigned Counts': [{
      json: { data: { usersWorkTypeAssignedCounts: Object.entries(assignedBy).map(
        ([userId, assigned]) => ({ userId, assigned, workItemType: 'CLAIM_VALIDATION' }),
      ) } },
    }],
    'Step 3 - Capacities': [{ json: { data: { effectiveAssignmentSettings: [] } } }],
    extractInfo: [{ json: { dryRun: true } }],
  };
  const mk = (n) => ({ first: () => out[n]?.[0], all: () => out[n] ?? [] });
  return new Function('$', '$input', 'ctx', read(path.join(here, 'distribute.js')))(
    mk, mk('Step 3 - Capacities'), {},
  ).map((r) => r.json);
}

const item = (id, members, dailyLimit) => ({
  id, workItemType: 'CLAIM_VALIDATION', teamId: '1', groupId: '10', groupName: 'G',
  groupMembers: members, groupRoster: members.length, groupFallbacks: [],
  ownFacilityMembers: [], uniformCapacity: true,
  capacityRules: [{ family: 'CLAIM', limit: dailyLimit, visitLimit: null, allowExceed: false }],
  memberCaps: Object.fromEntries(members.map((m) => [m, null])),
  memberVisitCaps: Object.fromEntries(members.map((m) => [m, null])),
});

check("yesterday's unfinished work does not reduce today's allocation", () => {
  // The story's example, scaled: limit 5. T-0003 reports 0 for today, because
  // the member's 3 unfinished items were assigned yesterday and fall outside
  // the window. They must still receive a full 5.
  const members = ['A'];
  const assignments = Array.from({ length: 5 }, (_, i) => item(`b${i + 1}`, members, 5));
  const batches = distribute({ assignments, members, dailyLimit: 5, assignedBy: { A: 0 } });
  assert.equal(batches[0].workItemIds.length, 5, 'a full day on top of what is unfinished');
});

check("work assigned EARLIER TODAY does still count", () => {
  // The counterpart: a second run on the same day must see the first run's
  // work, or two runs a day would hand out double the limit.
  const members = ['A'];
  const assignments = Array.from({ length: 5 }, (_, i) => item(`b${i + 1}`, members, 5));
  const batches = distribute({ assignments, members, dailyLimit: 5, assignedBy: { A: 3 } });
  assert.equal(batches[0].workItemIds.length, 2, 'only the balance of the daily limit');
  assert.equal(batches[0].overflowCount, 3);
});

console.log(`\n${passed} passed, 0 failed`);
