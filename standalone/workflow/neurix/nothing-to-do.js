// The window held no unassigned work. Same summary shape as a real run, so a
// caller never has to special-case the empty night.
return [{ json: {
  correlationId: $('extractInfo').first().json.correlationId,
  model: 'v2-groups',
  dryRun: $('extractInfo').first().json.dryRun,
  totals: { ranked: 0, matched: 0, assigned: 0, unmatched: 0, overflow: 0 },
  message: 'No unassigned work in the requested window',
} }];
