// Gateway context and the run window, off the webhook.
//
// Neurix differences from the n8n original, all of them forced:
//  - `$trigger` does not bind inside a Code node here, so the webhook item is
//    read by name. Its shape is `{ body, headers, trigger }`, which carries
//    the same two fields the n8n node read.
//  - n8n's `$today` (Luxon) does not exist, so the T-0003 window is computed
//    here and read by that step as a plain string.
//  - Every tool request body is built as a JSON *string*, so the HTTP nodes
//    send it raw. Interpolating an object into a JSON body leaves it to the
//    engine whether the result is an object or its stringification; raw bytes
//    are not ambiguous, and this is a nightly job that cannot be watched.

// The blanket gate is OFF: `body.dryRun` decides, which is the n8n behaviour.
// What replaces it is narrower and is about WHERE, not whether - see below.
const FORCE_DRY_RUN = false;

/**
 * Endpoints a run must never write to by omission.
 *
 * `dryRun` defaults to false, so a caller that forgets the flag COMMITS. That
 * is tolerable against dev and unacceptable against the production estate, and
 * the difference between the two is one hostname in a field the caller sets.
 * So production needs `allowProductionCommit: true` said out loud; everywhere
 * else the caller's own flag is honoured.
 */
const PRODUCTION_HOSTS = ['api.sgh.iohealth.com'];

const w = $('Webhook').first().json;
const h = w.headers || {};
const b = w.body || {};

const optimaUrl = b.optimaUrl ?? 'https://api.opt-dev.iohealth.com/gateway/graphql';
const targetsProduction = PRODUCTION_HOSTS.some((host) => String(optimaUrl).includes(host));

const payload = { fromDate: b.fromDate, toDate: b.toDate };
if (Array.isArray(b.branchIds) && b.branchIds.length) payload.branchIds = b.branchIds;
if (Array.isArray(b.workItemTypes) && b.workItemTypes.length) {
  payload.workItemTypes = b.workItemTypes;
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const now = new Date();

const dryRun =
  FORCE_DRY_RUN ||
  b.dryRun === true ||
  (targetsProduction && b.allowProductionCommit !== true);

return [{ json: {
  correlationId: h['x-correlation-id'] ?? null,
  callbackUrl: h['x-callback-url'] ?? null,
  dryRun,
  // `Commit?` reads this. Kept separate from dryRun so the forced gate is
  // visible in the run output rather than inferred from a negation.
  commit: !dryRun,
  forcedDryRun: FORCE_DRY_RUN,
  // Visible in the run output so a dry result is never a mystery.
  targetsProduction,
  // Defaults to DEV on purpose. The caller normally sends `optimaUrl`, but a
  // call that forgets it still has to reach somewhere, and that somewhere must
  // not be production. Point it at production explicitly, from the caller,
  // when that is what is meant.
  optimaUrl,
  payload,
  countsFrom: ymd(now),
  countsTo: ymd(new Date(now.getTime() + 86400000)),
} }];
