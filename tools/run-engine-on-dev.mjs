/**
 * Runs the v2 engine against REAL io-optima-dev data, locally.
 *
 *   python tools/dev-login.py && node tools/run-engine-on-dev.mjs
 *
 * This needs no Neurix, no Cortex gateway and no credential: it fetches what
 * T-0001 and T-0002 would fetch, then runs the SAME `match-groups.js` and
 * `distribute.js` the workflow runs, through the same adapter. So when the
 * dev2 estate is down - as it is - this still answers the only question that
 * matters: does v2 route the real queue onto the real teams?
 *
 * Read-only. Nothing is assigned; `distribute` returns batches and stops.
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
  if (j.errors) throw new Error(j.errors.map((e) => e.message).join(' | '));
  return j.data;
};

/* ---- what the two tools return ---- */

const queue = await send(
  `mutation A($input: UnassignedEntitiesInput!) {
    assignmentUnassignedEntities(input: $input) {
      branchId facilityId workItemType
      workItems {
        id claimStatus department encounterType insurancePayer insuranceReceiver
        insurancePolicyGroupCode net network priority startDate visitId
      }
    }
  }`,
  { input: { fromDate: '2024-12-01', toDate: '2027-12-31' } },
);

const teams = await send(
  `query T($filter: OptimaTeamFilterInput, $availableOnly: Boolean) {
    optimaTeams(filter: $filter) {
      id name nameAr active branchIds equalShare allowExceedCapacity
      dailyLimit dailyVisitLimit capacity rcmManagerUserId
      criteria { dimension operator values locked }
      groups { id name active memberIds criteria { dimension operator values locked } }
      memberCapacities { userId dailyLimit dailyVisitLimit }
      members(availableOnly: $availableOnly) {
        userId unavailableToday
        user { defaultBranch { healthLicense } branches { healthLicense } }
      }
      usersDetails { id fullName firstName lastName email appRole isActive }
    }
    allocationDimensions {
      code label source lockable level offered valueType operators values { code label }
    }
  }`,
  { filter: { active: true }, availableOnly: true },
);

const items = queue.assignmentUnassignedEntities.flatMap((g) => g.workItems ?? []);
console.log(`queue:  ${items.length} work item(s) in ${queue.assignmentUnassignedEntities.length} group(s)`);
console.log(`teams:  ${teams.optimaTeams.length}, of which ${teams.optimaTeams.filter((t) => (t.criteria ?? []).length).length} carry criteria`);
console.log(`axes:   ${teams.allocationDimensions.length}\n`);

/* ---- run the engine, exactly as the workflow does ---- */

const out = {};
const mk = (name) => ({ first: () => out[name]?.[0], all: () => out[name] ?? [] });
const DEBUG_MG = process.env.MG_DEBUG;
const exec = (file, upstream) =>
  new Function('$', '$input', 'ctx', read(file))(mk, mk(upstream), {});

out.Webhook = [{ json: { body: { fromDate: '2024-12-01', toDate: '2027-12-31' }, headers: {} } }];
out.extractInfo = exec(path.join(nxDir, 'extract-info.js'), 'Webhook');
out['Step 0 - Unassigned Items'] = [{ json: { data: queue } }];
out['Rank Items'] = exec(path.join(nxDir, 'rank-items.js'), 'Step 0 - Unassigned Items');
out['Step 1 - Get Teams'] = [{ json: { data: teams } }];
out['Match Groups'] = exec(DEBUG_MG || path.join(wfDir, 'match-groups.js'), 'Step 1 - Get Teams');
out['Step 2 - Assigned Counts'] = [{ json: { data: { usersWorkTypeAssignedCounts: [] } } }];
out['Step 3 - Capacities'] = [{ json: { data: { effectiveAssignmentSettings: [] } } }];
out.Distribute = exec(path.join(wfDir, 'distribute.js'), 'Step 3 - Capacities');
out.Summarise = exec(path.join(nxDir, 'summarise.js'), 'Distribute');

/* ---- what happened ---- */

const matched = out['Match Groups'][0].json;
const asg = matched.assignments ?? [];
console.log('--- where each item landed');
for (const a of asg.slice(0, 5)) {
  console.log(`   ${String(a.id).slice(0, 28).padEnd(30)} team=${a.teamName} group=${a.groupName} members=${JSON.stringify(a.groupMembers)} roster=${a.groupRoster}`);
}
console.log(`ranked:    ${out['Rank Items'][0].json.items.length}`);
console.log(`matched:   ${(matched.assignments ?? matched.matched ?? []).length || 'see totals'}`);
console.log(`members:   ${(matched.userIds ?? []).length}`);
console.log(`unmatched: ${(matched.unmatched ?? []).length}`);
for (const u of (matched.unmatched ?? []).slice(0, 5)) {
  console.log(`   ${u.id} rejected on ${u.rejectedOn ?? '(unstated)'}`);
}
console.log(`\nbatches:   ${out.Distribute.length}`);
for (const b of out.Distribute.slice(0, 10)) {
  const j = b.json;
  console.log(`   assignee ${String(j.assigneeId).padEnd(6)} ${String(j.workItemType).padEnd(18)} ${(j.workItemIds ?? []).length} item(s)${j.skipped ? '  SKIPPED: ' + j.skipped : ''}`);
}
console.log(`\ntotals:    ${JSON.stringify(out.Summarise[0].json.totals)}`);
