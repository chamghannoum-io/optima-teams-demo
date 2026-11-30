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

// SAFETY GATE. While this is true, `Commit?` can only take the dry path and
// `Step 4 - Assign` is unreachable whatever the caller sends. Flip it to false
// to let `body.dryRun` decide, which is the n8n behaviour.
const FORCE_DRY_RUN = true;

const w = $('Webhook').first().json;
const h = w.headers || {};
const b = w.body || {};

const payload = { fromDate: b.fromDate, toDate: b.toDate };
if (Array.isArray(b.branchIds) && b.branchIds.length) payload.branchIds = b.branchIds;
if (Array.isArray(b.workItemTypes) && b.workItemTypes.length) {
  payload.workItemTypes = b.workItemTypes;
}

// The caller may send a Cortex component block; otherwise the well-known
// codes. T-004 is three digits on purpose - that is how it is registered in
// the gateway, and every other tool is four.
const served = (b.components && b.components[0] && b.components[0].components) || [];
const codeFor = (want, fallback) => {
  const hit = served.find((c) => String(c.componentCode || '').includes(want));
  return (hit && hit.componentCode) || fallback;
};
const tools = {
  T0001: codeFor('T-0001', 'T-0001'),
  T0002: codeFor('T-0002', 'T-0002'),
  T0003: codeFor('T-0003', 'T-0003'),
  T0004: codeFor('T-004', 'T-004'),
  T0005: codeFor('T-0005', 'T-0005'),
};

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const now = new Date();

const dryRun = FORCE_DRY_RUN ? true : b.dryRun === true;

return [{ json: {
  correlationId: h['x-correlation-id'] ?? null,
  callbackUrl: h['x-callback-url'] ?? null,
  dryRun,
  // `Commit?` reads this. Kept separate from dryRun so the forced gate is
  // visible in the run output rather than inferred from a negation.
  commit: !dryRun,
  forcedDryRun: FORCE_DRY_RUN,
  // Defaults to DEV on purpose. The caller normally sends `gatewayBaseUrl`, but a call that
  // forgets it still has to reach somewhere - and the somewhere it reaches should not be the
  // production estate. Point it at production explicitly, from the caller, when that is meant.
  gatewayBaseUrl:
    b.gatewayBaseUrl
    ?? 'https://api.cortexflow.dev2.iohealth.com/cortex-component-gateway/api/tool',
  tools,
  payload,
  t1Body: JSON.stringify({ input: payload }),
  countsFrom: ymd(now),
  countsTo: ymd(new Date(now.getTime() + 86400000)),
} }];
