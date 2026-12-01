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

/**
 * The gateway key lives in a Neurix credential, never in the DSL - but a
 * credential id is per INSTANCE, and this one is production's.
 *
 * Deploying the same DSL to dev2 therefore failed with `no credentials
 * available on this run (backend did not inject __credentials__)`, naming an
 * id that simply does not exist there. The build has to be told which
 * credential to reference for the instance it is building for.
 */
const GATEWAY_CREDENTIAL =
  process.env.NEURIX_GATEWAY_CREDENTIAL_ID || '01be7175-4fa4-4780-9559-8e401291a9ca';

/**
 * The engine calls OPTIMA's GraphQL gateway DIRECTLY - the Cortex component
 * gateway is not in the path.
 *
 * Going through Cortex meant a component had to be registered, granted to the
 * calling organisation, and resolved through a service whose own health check
 * reports DOWN; a tool call returned `500 Unable to connect to Redis` before
 * the GraphQL document was ever read. None of that is allocation logic, and
 * all of it sits between a run and the data it needs.
 *
 * `OPTIMA_CREDENTIAL` is an http-bearer credential in oauth2 mode: Neurix
 * posts the login body itself and reads `access_token` off the reply, so no
 * username or password appears anywhere in this DSL.
 */
const OPTIMA_CREDENTIAL =
  process.env.NEURIX_OPTIMA_CREDENTIAL_ID || '83cf0942-640a-48ab-8425-f887137f6108';
const WEBHOOK_PATH = 'rcm-auto-allocate-v2';

/**
 * Prepend the adapter to a node body. `upstream` is the node feeding this one,
 * which is what `$input` means; a body that never says `$input` still gets the
 * binding, harmlessly, rather than the build having to know which do.
 */
const script = (file, upstream, subs = {}) => {
  const src = path.join(file.startsWith('neurix/') ? here : wfDir, file.replace(/^neurix\//, ''));
  let body = read(src);
  for (const [token, value] of Object.entries(subs)) {
    body = body.replaceAll(token, JSON.stringify(value));
  }
  return (
    `${adapter.replaceAll('__UPSTREAM__', JSON.stringify(upstream ?? ''))}\n` +
    `/* ---- ${file} ---- */\n` +
    body
  );
};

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

const code = (id, name, file, upstream, wiring, subs) =>
  node(
    id,
    name,
    'Code',
    {
      language: 'js',
      mode: 'runOnceForAllItems',
      timeoutMs: 120000,
      script: script(file, upstream, subs),
      __pos__: wiring.__pos__,
    },
    wiring,
  );


/**
 * One GraphQL call to OPTIMA.
 *
 * The body is assembled in the expression rather than at build time because
 * three of the five need values from earlier nodes. The document itself is a
 * build-time literal, so what runs is exactly what is in this repository -
 * not something edited in a UI that then drifts from the tests.
 */
const gql = (id, name, operationName, query, variablesExpr, wiring) =>
  node(
    id,
    name,
    'HttpRequest',
    {
      method: 'POST',
      url: "{{ $node['cfg'][0].json.optimaUrl }}",
      // `json` + `body`, NOT `raw` + `bodyRaw`. A raw body is accepted by the
      // validator and then sent as something the GraphQL endpoint rejects, so
      // the node fails for a reason that reads like a query problem.
      bodyContentType: 'json',
      body:
        `{{ JSON.stringify({ operationName: ${JSON.stringify(operationName)}, ` +
        `query: ${JSON.stringify(query)}, variables: ${variablesExpr} }) }}`,
      // `type` as well as `kind`: the engine reads one, the editor the other.
      auth: { kind: 'bearer', type: 'bearer', credentialId: OPTIMA_CREDENTIAL },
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

/* ---- the documents, verified against the deployed io-optima-dev backend --- */

const Q_UNASSIGNED = `mutation AssignmentUnassignedEntities($input: UnassignedEntitiesInput!) {
  assignmentUnassignedEntities(input: $input) {
    branchId
    facilityId
    workItemType
    workItems {
      id
      claimStatus
      department
      encounterType
      insurancePayer
      insuranceReceiver
      insurancePolicyGroupCode
      net
      network
      priority
      startDate
      visitId
    }
  }
}`;

// allocationDimensions rides on THIS document on purpose: match-groups.js
// reads it as `raw.data?.allocationDimensions` off the Get Teams response.
// Fetched separately it never reaches the matcher, which then falls back to
// its own hardcoded registry and routes by rules nobody configured.
const Q_TEAMS = `query OptimaTeams($filter: OptimaTeamFilterInput, $availableOnly: Boolean) {
  optimaTeams(filter: $filter) {
    id
    name
    nameAr
    active
    branchIds
    equalShare
    allowExceedCapacity
    dailyLimit
    dailyVisitLimit
    capacity
    rcmManagerUserId
    criteria { dimension operator values locked }
    groups {
      id
      name
      active
      memberIds
      criteria { dimension operator values locked }
    }
    memberCapacities { userId dailyLimit dailyVisitLimit }
    members(availableOnly: $availableOnly) {
      userId
      unavailableToday
      # A member's OWN facility, for "own facility first" (AA-US-007, 010, 012,
      # 013). Read through members.user rather than usersDetails so it arrives
      # keyed by the RAW user id - usersDetails[].id is base64, and the engine
      # would otherwise have to decode it to line the two up.
      user { defaultBranch { healthLicense } branches { healthLicense } }
    }
    usersDetails { id fullName firstName lastName email appRole isActive }
  }
  allocationDimensions {
    code
    label
    source
    lockable
    level
    offered
    valueType
    operators
    values { code label }
  }
}`;

// fromDate/toDate are Instant, NOT LocalDate. Declaring LocalDate fails
// validation as a bare "Incorrect Query" naming no field.
const Q_COUNTS = `query UsersWorkTypeAssignedCounts($userIds: [ID!]!, $workItemTypes: [WorkItemType!], $fromDate: Instant, $toDate: Instant) {
  usersWorkTypeAssignedCounts(userIds: $userIds, workItemTypes: $workItemTypes, fromDate: $fromDate, toDate: $toDate) {
    userId
    workItemType
    assigned
  }
}`;

// userIds is [Long!]! - not [ID!], and non-null. Values coerce from strings.
const Q_CAPACITIES = `query EffectiveAssignmentSettings($teamId: ID, $userIds: [Long!]!) {
  effectiveAssignmentSettings(teamId: $teamId, userIds: $userIds) {
    userId
    teamId
    maxClaim
    maxAuth
    source
  }
}`;

const Q_ASSIGN = `mutation AssignWorkItems($input: AssignWorkItemsInput!) {
  assignWorkItems(input: $input) {
    success
    message
    totalCount
  }
}`;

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

    gql('t1', 'Step 0 - Unassigned Items', 'AssignmentUnassignedEntities', Q_UNASSIGNED,
      "{ input: $node['cfg'][0].json.payload }",
      { next: 'rank', __pos__: P(2, 0) }),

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

    // branchIds is deliberately NOT passed. In v2 the facility is a CRITERION,
    // not a column on the team, and `servesFacility` already treats a team
    // with no branches as serving every branch. Filtering server-side by the
    // queue's branch contradicted that: a correctly configured v2 team with
    // `branchIds: []` was excluded before the matcher saw it, and the run
    // reported `matched: 0, rejectedOn: null` - no group was ever considered.
    gql('t2', 'Step 1 - Get Teams', 'OptimaTeams', Q_TEAMS,
      "{ filter: { ids: null, branchIds: null, name: null, active: true }, availableOnly: true }",
      { next: 'match', __pos__: P(5, 0) }),

    code('match', 'Match Groups', 'match-groups.js', 'Step 1 - Get Teams', {
      next: 't3',
      __pos__: P(6, 0),
    }),

    gql('t3', 'Step 2 - Assigned Counts', 'UsersWorkTypeAssignedCounts', Q_COUNTS,
      "{ userIds: $node['match'][0].json.userIds, workItemTypes: $node['match'][0].json.workItemTypes, fromDate: $node['cfg'][0].json.countsFrom, toDate: $node['cfg'][0].json.countsTo }",
      { next: 't4', __pos__: P(7, 0) }),

    gql('t4', 'Step 3 - Capacities', 'EffectiveAssignmentSettings', Q_CAPACITIES,
      "{ teamId: null, userIds: $node['match'][0].json.userIds }",
      { next: 'dist', __pos__: P(8, 0) }),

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

    gql('t5', 'Step 4 - Assign', 'AssignWorkItems', Q_ASSIGN,
      "{ input: { assigneeId: $json.assigneeId, workItemIds: $json.workItemIds, workItemType: $json.workItemType } }",
      { __pos__: P(12, 1), parentScope: 'loop' }),

    code('sum', 'Summarise', 'neurix/summarise.js', 'Distribute', {
      next: 'resp',
      __pos__: P(13, 0),
    }),

    /**
     * `firstIncomingItem` returns the TRIGGER payload on this engine, not the
     * node that fed Respond - so a completed run answered with the caller's
     * own request and the totals were invisible. A run you cannot read is the
     * silent-success failure in its purest form: status 200, nodesFailed
     * false, and no way to tell allocation from a no-op.
     *
     * `responseKind: 'body'` with an explicit expression is what the other
     * workflows on this instance use. Both branches are handled, because
     * Summarise never ran on an empty night.
     */
    node('resp', 'Respond', 'RespondToWebhook', {
      responseKind: 'body',
      mode: 'literal',
      headers: { 'Content-Type': 'application/json' },
      statusCode: 200,
      body:
        "{{ JSON.stringify(($node['sum'] && $node['sum'][0]) ? $node['sum'][0].json" +
        " : (($node['none'] && $node['none'][0]) ? $node['none'][0].json" +
        " : { error: 'neither Summarise nor Nothing To Do produced an item' })) }}",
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
        // Two runs a day: 00:00 and 13:00 UTC. AA-US-012 and AA-US-013 ask for
        // "once in the morning and once after 12 pm"; AA-US-010 asks for one
        // daily run, and the second pass is harmless for it because a claim
        // allocated in the first is no longer unassigned by the second.
        //
        // A genuinely PER-TEAM schedule is not buildable yet: OptimaTeam
        // carries no schedule field, so there is nothing for the engine to
        // read. Raised on AA-US-007.
        rules: [{ field: 'cron', expression: '0 0,13 * * *' }],
        cron: '0 0,13 * * *',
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
