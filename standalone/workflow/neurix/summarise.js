// Lifted verbatim from the n8n workflow's `Summarise` node by
// build-neurix.mjs's companion extraction; kept as a file so it can be
// linted and diffed. The Neurix adapter supplies $ and $input.

// Roll the run into one allocation summary.
let batches = [];
try { batches = $('Distribute').all().map(i => i.json).filter(b => !b.skipped); } catch (e) {}
let results = [];
try { results = $('Step 4 - Assign').all().map(i => i.json); } catch (e) {}

const matched = $('Match Groups').first().json;
const dryRun = $('extractInfo').first().json.dryRun;

const byGroup = {};
for (const a of (matched.assignments || [])) {
  if (!byGroup[a.groupName]) byGroup[a.groupName] = { group: a.groupName, team: a.teamName, matched: 0 };
  byGroup[a.groupName].matched += 1;
}
const assigned = batches.reduce((n, b) => n + (b.workItemIds?.length ?? 0), 0);

return [{ json: {
  correlationId: $('extractInfo').first().json.correlationId,
  model: 'v2-groups',
  dryRun,
  totals: {
    ranked: $('Rank Items').first().json.items.length,
    matched: (matched.assignments || []).length,
    assigned,
    unmatched: (matched.unmatched || []).length,
    overflow: batches[0]?.overflowCount ?? 0
  },
  byGroup: Object.values(byGroup),
  byAssignee: batches.map(b => ({ assigneeId: b.assigneeId, group: b.groupName,
                                  workItemType: b.workItemType, count: b.workItemIds.length })),
  unmatchedSample: (matched.unmatched || []).slice(0, 20),
  apiResults: results.map(r => r.data?.assignWorkItems ?? r.assignWorkItems ?? r)
} }];
