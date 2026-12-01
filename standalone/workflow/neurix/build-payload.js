// Midnight: the window is today+1 back to today-6, matching v1 exactly.
//
// The engine URL is a plain workspace variable, not a secret, so it can be
// repointed between the draft and the published webhook without editing the
// DSL. The gateway key is NOT here: the engine holds it as a credential,
// which is the whole reason this replaces the v1 trigger rather than porting
// it, since that node carried the key in its headers.
const now = new Date();
const toDate = new Date(now.getTime() + 86400000);
const fromDate = new Date(toDate.getTime() - 7 * 86400000);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

const vars = ctx.__vars__ || {};

return [{ json: {
  engineUrl: vars.rcm_allocate_engine_url || '',
  body: JSON.stringify({
    fromDate: ymd(fromDate),
    toDate: ymd(toDate),
    branchIds: [],
    // Belt and braces: the engine pins this too, but a trigger that defaults
    // to committing is one edit away from a live night.
    dryRun: true,
  }),
} }];
