/**
 * The Neurix port must decide every item exactly as the n8n engine does.
 *
 *   node workflow/neurix/neurix-parity.test.mjs
 *
 * The two engines share `match-groups.js` and `distribute.js` verbatim, so
 * what is actually under test here is the ADAPTER: the `{status, body}`
 * unwrap, the `$`/`$input` bindings, and the Neurix-only nodes beside them
 * (extract-info, assign-batches, rank-items, summarise).
 *
 * That is where a port goes wrong silently. An unwrap that misses leaves every
 * tool response undefined, which reads as "nothing matched" rather than as a
 * failure - a green nightly run that allocated nothing.
 *
 * Both sides run here, in-process, against the same captured fixture. The
 * numbers are also asserted against what the Neurix sandbox returned for the
 * same input, recorded below, so a drift in either engine shows up as a
 * failing assertion rather than as a number nobody re-checked.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wfDir = path.join(here, '..');
const repo = path.join(here, '..', '..', '..');

const read = (p) => fs.readFileSync(p, 'utf8');
const adapter = read(path.join(here, 'adapter.js'));

const fixture = JSON.parse(read(path.join(repo, 'docs', 'n8n-fixture-payload-v3.json'))).fixtures;

/**
 * The sandbox refuses a stub over 64 KB per node, so the run that produced
 * EXPECTED used the first 20 work items of each entity. Trimming the same way
 * here is what makes the two comparable.
 */
const STUB_CAP = 20;
const entities = fixture.assignmentUnassignedEntities.map((e) => ({
  ...e,
  workItems: (e.workItems ?? []).slice(0, STUB_CAP),
}));

/**
 * Observed on Neurix, run id 8f0... , engine version 3, sandbox - against the
 * capture as it stood when that run was made, which ranked 220 items.
 *
 * `capture-fixtures.mjs` rewrites that capture from dev, and the absolute
 * numbers move with the data when it does. Re-deriving them from THIS code
 * would assert the engine against itself and prove nothing, so they stay
 * pinned to the run that was actually observed and are reported as stale -
 * loudly - once the capture no longer matches it. Everything below that
 * compares the two engines to each other is capture-independent and always
 * runs; that is what actually covers the adapter.
 */
const EXPECTED = {
  totals: { ranked: 220, matched: 152, assigned: 152, unmatched: 68, overflow: 0 },
  batches: 15,
  members: 41,
};

/**
 * Run a node body the way an engine would.
 *
 * `wrapHttp` is the whole point: with it on, every tool response is handed
 * over in the `{status, body}` envelope Neurix produces and the adapter has
 * to strip it; with it off, the bodies are flat as n8n delivers them and the
 * sources run bare. Same fixture, same assertions, both engines.
 */
function runEngine({ wrapHttp }) {
  const out = {};
  const mk = (name) => ({ first: () => out[name]?.[0], all: () => out[name] ?? [] });

  const tool = (data) => [{ json: wrapHttp ? { status: 200, body: { data } } : { data } }];

  const exec = (file, upstreamName) => {
    const body = read(file);
    // The adapter DECLARES $ and $input out of ctx, so they must not also be
    // parameters here - that is a redeclaration. On Neurix they are globals
    // rather than lexical bindings, which is why the same script runs there;
    // the engine's own sandbox runs prove it.
    if (wrapHttp) {
      const ctx = { __nodeNameToId__: {}, ...out };
      const src = `${adapter.replaceAll('__UPSTREAM__', JSON.stringify(upstreamName))}\n${body}`;
      return new Function('ctx', src)(ctx);
    }
    return new Function('$', '$input', 'ctx', body)(mk, mk(upstreamName), {});
  };

  out.Webhook = [{ json: {
    body: { fromDate: '2026-11-11', toDate: '2026-11-18', branchIds: [], dryRun: false },
    headers: { 'x-correlation-id': 'parity' },
  } }];
  out.extractInfo = exec(path.join(here, 'extract-info.js'), 'Webhook');
  out['Step 0 - Unassigned Items'] = tool({ assignmentUnassignedEntities: entities });
  out['Rank Items'] = exec(path.join(here, 'rank-items.js'), 'Step 0 - Unassigned Items');
  out['Step 1 - Get Teams'] = tool({
    optimaTeams: fixture.optimaTeams,
    allocationDimensions: fixture.allocationDimensions,
  });
  out['Match Groups'] = exec(path.join(wfDir, 'match-groups.js'), 'Step 1 - Get Teams');
  out['Step 2 - Assigned Counts'] = tool({
    usersWorkTypeAssignedCounts: fixture.usersWorkTypeAssignedCounts,
  });
  out['Step 3 - Capacities'] = tool({
    effectiveAssignmentSettings: fixture.effectiveAssignmentSettings,
  });
  out.Distribute = exec(path.join(wfDir, 'distribute.js'), 'Step 3 - Capacities');
  out['Assign Batches'] = exec(path.join(here, 'assign-batches.js'), 'Distribute');
  out.Summarise = exec(path.join(here, 'summarise.js'), 'Distribute');
  return out;
}

let passed = 0;
let stale = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const n8n = runEngine({ wrapHttp: false });
const neurix = runEngine({ wrapHttp: true });

/** Did the capture change under the recorded run? */
const ranked = n8n['Rank Items'][0].json.items.length;
const onRecordedCapture = ranked === EXPECTED.totals.ranked;

/** An assertion that is only meaningful against the capture EXPECTED was recorded on. */
const pinned = (name, fn) => {
  if (!onRecordedCapture) {
    stale += 1;
    console.log(`  --  ${name} (capture refreshed: ${ranked} ranked, pin recorded at ${EXPECTED.totals.ranked})`);
    return;
  }
  check(name, fn);
};

pinned('n8n form matches the recorded Neurix run', () => {
  assert.deepEqual(n8n.Summarise[0].json.totals, EXPECTED.totals);
  assert.equal(n8n.Distribute.length, EXPECTED.batches);
  assert.equal(n8n['Match Groups'][0].json.userIds.length, EXPECTED.members);
});

pinned('adapter form matches the recorded Neurix run', () => {
  assert.deepEqual(neurix.Summarise[0].json.totals, EXPECTED.totals);
  assert.equal(neurix.Distribute.length, EXPECTED.batches);
  assert.equal(neurix['Match Groups'][0].json.userIds.length, EXPECTED.members);
});

check('both engines agree on every total', () => {
  // Capture-independent, and the assertion that actually covers the adapter:
  // whatever the data, the two forms must decide it identically.
  assert.deepEqual(neurix.Summarise[0].json.totals, n8n.Summarise[0].json.totals);
  assert.equal(neurix.Distribute.length, n8n.Distribute.length);
  assert.equal(
    neurix['Match Groups'][0].json.userIds.length,
    n8n['Match Groups'][0].json.userIds.length,
  );
});

check('both engines place every item on the same assignee', () => {
  const key = (rows) =>
    rows
      .map((r) => `${r.json.assigneeId}:${r.json.workItemType}:${[...r.json.workItemIds].sort().join(',')}`)
      .sort();
  assert.deepEqual(key(neurix.Distribute), key(n8n.Distribute));
});

check('both engines reject the same items for the same reason', () => {
  const key = (o) =>
    (o['Match Groups'][0].json.unmatched ?? [])
      .map((u) => `${u.id}:${u.rejectedOn ?? ''}`)
      .sort();
  assert.deepEqual(key(neurix), key(n8n));
});

check('the unwrap is load-bearing, not incidental', () => {
  // Without the adapter, the Neurix envelope hides every tool response. If
  // this ever stops failing, the envelope changed and the adapter is lying.
  const blind = (() => {
    const out = {};
    const mk = (name) => ({ first: () => out[name]?.[0], all: () => out[name] ?? [] });
    out.Webhook = [{ json: { body: {}, headers: {} } }];
    out.extractInfo = new Function('ctx',
      `${adapter.replaceAll('__UPSTREAM__', '"Webhook"')}\n${read(path.join(here, 'extract-info.js'))}`,
    )({ __nodeNameToId__: {}, Webhook: out.Webhook });
    out['Step 0 - Unassigned Items'] = [{ json: { status: 200, body: { data: { assignmentUnassignedEntities: entities } } } }];
    return new Function('$', '$input', 'ctx', read(path.join(here, 'rank-items.js')))(
      mk, mk('Step 0 - Unassigned Items'), {},
    );
  })();
  assert.equal(blind[0].json.items.length, 0, 'bare sources must NOT see through the envelope');
});

check('Assign Batches drops the no-capacity sentinel', () => {
  const rows = neurix['Assign Batches'][0].json;
  assert.equal(rows.count, neurix.Distribute.length);
  assert.ok(rows.batches.every((b) => !b.skipped && b.workItemIds.length > 0));
});

check('the shipped DSL cannot commit to production by omission', () => {
  const dsl = JSON.parse(
    read(path.join(repo, 'docs', 'neurix', 'RCM Auto-Allocate v2 - Engine.cortex.json')),
  ).dsl;
  const cfg = dsl.nodes.find((n) => n.id === 'cfg');
  // The blanket dry-run gate is deliberately off - the caller decides. What
  // must never be possible is committing to PRODUCTION by omission, so the
  // host list and the explicit opt-in are what this now guards.
  assert.match(cfg.config.script, /PRODUCTION_HOSTS/);
  assert.match(cfg.config.script, /api\.sgh\.iohealth\.com/);
  assert.match(cfg.config.script, /allowProductionCommit !== true/);
  // dryRun must stay true for production unless that flag is sent.
  assert.match(cfg.config.script, /targetsProduction && b\.allowProductionCommit !== true/);
  // Loop.over must stay a path. An expression there resolves to null at run
  // time and the validator does not catch it.
  const loop = dsl.nodes.find((n) => n.id === 'loop');
  assert.match(loop.config.over, /^\{\{ \$node\['batches'\]\[0\]\.json\.batches \}\}$/);
  // No secret may ride in the DSL; the gateway key is a credential reference.
  assert.ok(!/x-api-key"\s*:\s*"[A-Za-z0-9_-]{16,}/i.test(JSON.stringify(dsl)));
});

console.log(
  `\n${passed} passed, 0 failed` +
    (stale ? `, ${stale} pinned check(s) skipped - the capture was refreshed since the recorded run` : ''),
);
