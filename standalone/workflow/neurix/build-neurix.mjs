/**
 * Generates the two Neurix workflows from the shared Code node sources.
 *
 *   node workflow/neurix/build-neurix.mjs [--check]
 *
 * The matcher and the distributor are NOT reimplemented for Neurix: the same
 * `workflow/match-groups.js` and `workflow/distribute.js` that run in n8n are
 * prepended with `adapter.js` and dropped in as-is, so `matcher-parity` and
 * `registry-parity` still cover the engine that runs here. Anything Neurix
 * genuinely needs differently lives in the adapter or in a file beside it.
 *
 * Output: docs/neurix/*.cortex.json, importable in the Neurix UI and the exact
 * DSL that post-to-neurix.mjs sends over MCP.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wfDir = path.join(here, '..');
const outDir = path.join(here, '..', '..', '..', 'docs', 'neurix');

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const adapter = read(path.join(here, 'adapter.js'));

/** The gateway key lives in a Neurix credential, never in the DSL. */
const GATEWAY_CREDENTIAL = '01be7175-4fa4-4780-9559-8e401291a9ca'; // "X-API-Key"
const WEBHOOK_PATH = 'rcm-auto-allocate-v2';

/**
 * Prepend the adapter to a node body. `upstream` is the node feeding this one,
 * which is what `$input` means; a body that never says `$input` still gets the
 * binding, harmlessly, rather than the build having to know which do.
 */
const script = (file, upstream) =>
  `${adapter.replaceAll('__UPSTREAM__', JSON.stringify(upstream ?? ''))}\n` +
  `/* ---- ${file} ---- */\n` +
  read(path.join(file.startsWith('neurix/') ? here : wfDir, file.replace(/^neurix\//, '')));

const node = (id, name, type, config, wiring = {}) => ({
  id,
  name,
  type,
  config,
  next: wiring.next ?? null,
  onTrue: wiring.onTrue ?? null,
  onFalse: wiring.onFalse ?? null,
  slots: null,
  disabled: null,
  compensator: null,
  parentScope: wiring.parentScope ?? null,
});

const code = (id, name, file, upstream, wiring) =>
  node(
    id,
    name,
    'Code',
    {
      language: 'js',
      mode: 'runOnceForAllItems',
      timeoutMs: 120000,
      script: script(file, upstream),
      __pos__: wiring.__pos__,
    },
    wiring,
  );

/**
 * A tool call. The body is sent RAW: the gateway wants exactly these bytes,
 * and a JSON body assembled from an expression leaves it to the engine whether
 * an object survives as an object. Raw removes the question, and this is a
 * nightly job nobody is watching when it runs.
 */
const tool = (id, name, toolKey, bodyExpr, wiring) =>
  node(
    id,
    name,
    'HttpRequest',
    {
      method: 'POST',
      url: `{{ $node['cfg'][0].json.gatewayBaseUrl }}/{{ $node['cfg'][0].json.tools.${toolKey} }}`,
      bodyContentType: 'raw',
      rawContentType: 'application/json',
      bodyRaw: bodyExpr,
      auth: { kind: 'header', credentialId: GATEWAY_CREDENTIAL },
      timeoutMs: 120000,
      retry: {
        enabled: true,
        maxAttempts: 3,
        backoff: 'exponential',
        baseDelayMs: 1000,
        retryOn: '429, 5xx',
      },
      __pos__: wiring.__pos__,
    },
    wiring,
  );

const P = (x, y) => ({ x: x * 240, y: y * 150 });

/* ---- the engine ---- */

const engine = {
  version: 1,
  startNodeId: 'hook',
  parallelBranches: null,
  n8nCompatExecution: null,
  nodes: [
    node(
      'hook',
      'Webhook',
      'WebhookTrigger',
      {
        method: 'POST',
        path: WEBHOOK_PATH,
        // The caller waits for the summary, so the response comes from a node.
        responseMode: 'responseNode',
        __pos__: P(0, 0),
      },
      { next: 'cfg' },
    ),

    code('cfg', 'extractInfo', 'neurix/extract-info.js', 'Webhook', {
      next: 't1',
      __pos__: P(1, 0),
    }),

    tool('t1', 'Step 0 - Unassigned Items', 'T0001', "{{ $node['cfg'][0].json.t1Body }}", {
      next: 'rank',
      __pos__: P(2, 0),
    }),

    code('rank', 'Rank Items', 'neurix/rank-items.js', 'Step 0 - Unassigned Items', {
      next: 'any',
      __pos__: P(3, 0),
    }),

    node(
      'any',
      'Any items?',
      'IfElse',
      { expr: "{{ ($node['rank'][0].json.items || []).length > 0 }}", __pos__: P(4, 0) },
      { onTrue: 't2', onFalse: 'none' },
    ),

    // Both branches are wired. An IfElse with a dead side is a silent stop on
    // this engine, and an empty night must still answer the caller.
    code('none', 'Nothing To Do', 'neurix/nothing-to-do.js', 'Any items?', {
      next: 'resp',
      __pos__: P(5, 1),
    }),

    tool(
      't2',
      'Step 1 - Get Teams',
      'T0002',
      "{{ JSON.stringify({ filter: { ids: null, branchIds: $node['rank'][0].json.branchIds, name: null, active: true } }) }}",
      { next: 'match', __pos__: P(5, 0) },
    ),

    code('match', 'Match Groups', 'match-groups.js', 'Step 1 - Get Teams', {
      next: 't3',
      __pos__: P(6, 0),
    }),

    tool(
      't3',
      'Step 2 - Assigned Counts',
      'T0003',
      "{{ JSON.stringify({ userIds: $node['match'][0].json.userIds, workItemTypes: $node['match'][0].json.workItemTypes, fromDate: $node['cfg'][0].json.countsFrom, toDate: $node['cfg'][0].json.countsTo }) }}",
      { next: 't4', __pos__: P(7, 0) },
    ),

    tool(
      't4',
      'Step 3 - Capacities',
      'T0004',
      "{{ JSON.stringify({ teamId: null, userIds: $node['match'][0].json.userIds }) }}",
      { next: 'dist', __pos__: P(8, 0) },
    ),

    code('dist', 'Distribute', 'distribute.js', 'Step 3 - Capacities', {
      next: 'gate',
      __pos__: P(9, 0),
    }),

    // extractInfo pins `commit` to false while FORCE_DRY_RUN is set, so the
    // true side is unreachable by construction, not by convention.
    node(
      'gate',
      'Commit?',
      'IfElse',
      { expr: "{{ $node['cfg'][0].json.commit === true }}", __pos__: P(10, 0) },
      { onTrue: 'batches', onFalse: 'sum' },
    ),

    // Loop.over takes a PATH, not an expression: {{ $node['id'][0].json.path }}
    // and nothing richer. A .map().filter() there validates clean and then
    // resolves to null at run time, which is a failed nightly run for a reason
    // no validator reports. So the list is built here and addressed by path.
    code('batches', 'Assign Batches', 'neurix/assign-batches.js', 'Distribute', {
      next: 'loop',
      __pos__: P(11, 0),
    }),

    // Distribute emits one item per assignee batch, and an HttpRequest node on
    // this engine has been observed making ONE call for many input items. A
    // Loop container makes the fan-out explicit instead of trusting per-item
    // semantics that would silently assign only the first batch.
    node(
      'loop',
      'Assign Loop',
      'Loop',
      {
        over: "{{ $node['batches'][0].json.batches }}",
        as: 'item',
        batchSize: 1,
        bodyStart: 't5',
        __pos__: P(12, 0),
      },
      { next: 'sum' },
    ),

    tool(
      't5',
      'Step 4 - Assign',
      'T0005',
      '{{ JSON.stringify({ input: { assigneeId: $json.assigneeId, workItemIds: $json.workItemIds, workItemType: $json.workItemType } }) }}',
      { __pos__: P(12, 1), parentScope: 'loop' },
    ),

    code('sum', 'Summarise', 'neurix/summarise.js', 'Distribute', {
      next: 'resp',
      __pos__: P(13, 0),
    }),

    node('resp', 'Respond', 'RespondToWebhook', {
      responseKind: 'firstIncomingItem',
      statusCode: 200,
      __pos__: P(14, 0),
    }),
  ],
};

/* ---- the nightly trigger ---- */

const nightly = {
  version: 1,
  startNodeId: 'cron',
  parallelBranches: null,
  n8nCompatExecution: null,
  nodes: [
    node(
      'cron',
      'Every Midnight',
      'ScheduleTrigger',
      {
        rules: [{ field: 'cron', expression: '0 0 * * *' }],
        cron: '0 0 * * *',
        __pos__: P(0, 0),
      },
      { next: 'win' },
    ),

    node(
      'win',
      'Build Payload',
      'Code',
      {
        language: 'js',
        mode: 'runOnceForAllItems',
        __pos__: P(1, 0),
        script: read(path.join(here, 'build-payload.js')),
      },
      { next: 'fire' },
    ),

    node(
      'fire',
      'Trigger Engine',
      'HttpRequest',
      {
        method: 'POST',
        url: "{{ $node['win'][0].json.engineUrl }}",
        bodyContentType: 'raw',
        rawContentType: 'application/json',
        bodyRaw: "{{ $node['win'][0].json.body }}",
        // The engine answers from a RespondToWebhook node, so this call is
        // held open for the whole run.
        timeoutMs: 600000,
        __pos__: P(2, 0),
      },
      { next: null },
    ),
  ],
};

const wrap = (name, description, triggerType, dsl) => ({
  name,
  description,
  triggerType,
  tags: [],
  dsl,
  exportedAt: new Date().toISOString(),
  exportedFrom: 'https://neurix.uae.iohealth.com',
});

const files = {
  'RCM Auto-Allocate v2 - Engine.cortex.json': wrap(
    'RCM Auto-Allocate v2 - Engine',
    'v2 allocation: teams are containers, groups carry criteria, narrowest group wins. ' +
      'Ranking unchanged from v1. body.dryRun is currently overridden - extractInfo pins ' +
      'FORCE_DRY_RUN, so Step 4 - Assign is unreachable until that is flipped.',
    'Webhook',
    engine,
  ),
  'RCM Auto-Allocate v2 - Nightly.cortex.json': wrap(
    'RCM Auto-Allocate v2 - Nightly',
    'Midnight schedule. Builds the rolling 7-day window and calls the engine webhook. ' +
      'Replaces the v1 "RCM Auto Assign - Midnight Trigger", whose API key was in the node.',
    'Schedule',
    nightly,
  ),
};

const check = process.argv.includes('--check');
fs.mkdirSync(outDir, { recursive: true });
let changed = 0;
for (const [file, doc] of Object.entries(files)) {
  const target = path.join(outDir, file);
  const next = JSON.stringify(doc, null, 2);
  const prev = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  // exportedAt moves every build; compare everything else.
  const strip = (s) => (s ?? '').replace(/"exportedAt": "[^"]*"/, '');
  if (strip(prev) === strip(next)) {
    console.log(`  = ${file} (unchanged)`);
    continue;
  }
  changed += 1;
  if (check) {
    console.log(`  ! ${file} DIFFERS`);
    continue;
  }
  fs.writeFileSync(target, next);
  console.log(`  > ${file} (${doc.dsl.nodes.length} nodes, ${next.length} bytes)`);
}
if (check) {
  console.log(changed ? `\n${changed} file(s) out of date` : '\nneurix workflows are in sync');
  process.exit(changed ? 1 : 0);
}
console.log(changed ? '\nwrote docs/neurix/' : '\nnothing to write');
