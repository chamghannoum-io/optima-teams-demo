// Collapse Distribute's per-assignee items into ONE item carrying a list, so
// the Loop can address it by path.
//
// This node exists because of a Neurix constraint, not an allocation one:
// `Loop.over` accepts a plain field path - the current item, another node's
// output, or a workspace variable - and nothing richer. An expression that
// maps or filters passes validation and then resolves to null at run time,
// which is a failed nightly run for a reason no validator reports. Verified
// against the live instance.
//
// The skipped row (Distribute's "no capacity anywhere" sentinel) is dropped
// here rather than in the loop body, so the iteration count is the number of
// calls that will actually be made.
const rows = $('Distribute').all()
  .map((i) => i.json)
  .filter((b) => b && !b.skipped && (b.workItemIds || []).length);

return [{ json: { batches: rows, count: rows.length } }];
