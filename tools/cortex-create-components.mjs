/**
 * Creates (or updates) the six v2 allocation components in Cortex.
 *
 *   node tools/cortex-create-components.mjs            # dry run, writes nothing
 *   node tools/cortex-create-components.mjs --apply
 *
 * The documents are the ones in docs/CORTEX-V2-COMPONENTS.md, verified against
 * the deployed io-optima-dev backend. Nothing here prints a secret: the admin
 * password and the OPTIMA client secret are read from .env, sent, and never
 * logged.
 *
 * Two ways to authenticate, because the first needs access not everyone has:
 *
 *   --auth=login   (default) the dev service account already in .env, posted
 *                  to OPTIMA's own login API. Needs no Keycloak admin.
 *   --auth=client  client_credentials against the integration-token endpoint,
 *                  using OPTIMA_DEV_CLIENT_ID / OPTIMA_DEV_CLIENT_SECRET.
 *                  Cleaner, but the secret lives in Keycloak on prd-sehhati
 *                  and reading it needs `keycloak.manage` on io-optima-dev.
 *
 * Either way the existing OPTIMA_CLIENT_* pair is never used: it points at
 * api.sgh.iohealth.com, which is PRODUCTION, and wiring a dev component to it
 * would be far worse than this script refusing to run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(repo, '.env'), 'utf8')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
);

const APPLY = process.argv.includes('--apply');

const CORTEX_GQL = 'https://api.cor2-dev2.iohealth.com/graphql';
const CORTEX_LOGIN = 'https://keycloak.cor2-dev2.iohealth.com/auth/realms/jhipster/api/login';
const OPTIMA_GQL = 'https://api.opt-dev.iohealth.com/gateway/graphql';
const OPTIMA_JWT_URL =
  'https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/integration-token';

/* ---- auth ---- */

const MODE = (process.argv.find((a) => a.startsWith('--auth=')) ?? '--auth=login').slice(7);

/**
 * The login API answers with `access_token`, the field Cortex's JWT auth
 * reads - the same call tools/dev-login.py makes, so it is known to work with
 * these credentials against this realm.
 */
const OPTIMA_LOGIN_URL = 'https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/login';

let authentication;
if (MODE === 'client') {
  if (!env.OPTIMA_DEV_CLIENT_ID || !env.OPTIMA_DEV_CLIENT_SECRET) {
    console.error(
      'Refusing to run: --auth=client needs OPTIMA_DEV_CLIENT_ID / OPTIMA_DEV_CLIENT_SECRET in .env.\n' +
        'Reading them needs keycloak.manage on io-optima-dev (realm prd-sehhati, client integration_client).\n' +
        'OPTIMA_CLIENT_ID/SECRET are PRODUCTION and must not be used here.\n' +
        'If you do not have that access, use the default --auth=login instead.',
    );
    process.exit(2);
  }
  authentication = {
    type: 'JWT',
    jwtUrl: OPTIMA_JWT_URL,
    jwtInput: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: env.OPTIMA_DEV_CLIENT_ID,
      client_secret: env.OPTIMA_DEV_CLIENT_SECRET,
      scope: env.OPTIMA_DEV_SCOPE || 'profile',
    }),
  };
} else if (MODE === 'login') {
  if (!env.OPTIMA_RCM_USERNAME || !env.OPTIMA_RCM_PASSWORD) {
    console.error('Refusing to run: OPTIMA_RCM_USERNAME / OPTIMA_RCM_PASSWORD are not in .env.');
    process.exit(2);
  }
  authentication = {
    type: 'JWT',
    jwtUrl: OPTIMA_LOGIN_URL,
    jwtInput: JSON.stringify({
      username: env.OPTIMA_RCM_USERNAME,
      password: env.OPTIMA_RCM_PASSWORD,
      appType: 'Vendor',
    }),
  };
} else {
  console.error(`Unknown --auth=${MODE}. Use "login" or "client".`);
  process.exit(2);
}

const login = async () => {
  const r = await fetch(CORTEX_LOGIN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: env.CORTEX_DEV_ADMIN_USERNAME,
      password: env.CORTEX_DEV_ADMIN_PASSWORD,
    }),
  });
  if (!r.ok) throw new Error(`Cortex login failed: ${r.status}`);
  const j = await r.json();
  return j.access_token ?? j.id_token;
};

const token = await login();

const gql = async (query, variables) => {
  const r = await fetch(CORTEX_GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors.map((e) => e.message).join('\n'));
  return j.data;
};

/* ---- the documents ---- */

const doc = (operationName, query, variables) => ({
  url: OPTIMA_GQL,
  operationName,
  query,
  variables: variables === null ? null : JSON.stringify(variables),
  responseFormat: 'JSON',
  headers: [],
  authentication,
});

const TOOLS = [
  {
    code: 'T-0001',
    name: 'OPTIMA v2 - Unassigned Work Items',
    description: 'Unassigned work across every type, with the fields v2 routes on.',
    access: 'READ',
    component: doc(
      'AssignmentUnassignedEntities',
      `mutation AssignmentUnassignedEntities($input: UnassignedEntitiesInput!) {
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
}`,
      { input: { fromDate: '2026-11-01', toDate: '2026-12-01' } },
    ),
  },
  {
    code: 'T-0002',
    name: 'OPTIMA v2 - Teams',
    description: 'Teams as containers: groups, criteria, capacity and supervisors.',
    access: 'READ',
    component: doc(
      'OptimaTeams',
      `query OptimaTeams($filter: OptimaTeamFilterInput, $availableOnly: Boolean) {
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
  # The registry rides on THIS response on purpose. match-groups.js reads it as
  # \`raw.data?.allocationDimensions\` off the Get Teams node - so served as a
  # separate tool it would never reach the matcher, which would then fall back
  # to its own hardcoded defaults and route by rules nobody configured. That
  # failure is silent: every item still matches something.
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
}`,
      { filter: { ids: null, branchIds: null, name: null, active: true }, availableOnly: true },
    ),
  },
  {
    code: 'T-0002B',
    name: 'OPTIMA v2 - Allocation Dimensions',
    description:
      'The routing-axis registry on its own. The engine does NOT call this - it reads the registry off T-0002. Kept for screens and for checking the registry in isolation.',
    access: 'READ',
    component: doc(
      'AllocationDimensions',
      `query AllocationDimensions {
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
}`,
      {},
    ),
  },
  {
    code: 'T-0003',
    name: 'OPTIMA v2 - Assigned Counts',
    description: "Each member's assigned count per work item type, for the run window.",
    access: 'READ',
    component: doc(
      'UsersWorkTypeAssignedCounts',
      // fromDate/toDate are Instant, NOT LocalDate. Declaring LocalDate fails
      // validation as a bare "Incorrect Query" naming no field.
      `query UsersWorkTypeAssignedCounts($userIds: [ID!]!, $workItemTypes: [WorkItemType!], $fromDate: Instant, $toDate: Instant) {
  usersWorkTypeAssignedCounts(userIds: $userIds, workItemTypes: $workItemTypes, fromDate: $fromDate, toDate: $toDate) {
    userId
    workItemType
    assigned
  }
}`,
      { userIds: [], workItemTypes: [], fromDate: null, toDate: null },
    ),
  },
  {
    code: 'T-0004',
    name: 'OPTIMA v2 - Effective Capacities',
    description: 'Fallback capacity source. v2 reads capacity off T-0002 first.',
    access: 'READ',
    component: doc(
      'EffectiveAssignmentSettings',
      // userIds is [Long!]! - numbers, not strings, and not [ID!].
      `query EffectiveAssignmentSettings($teamId: ID, $userIds: [Long!]!) {
  effectiveAssignmentSettings(teamId: $teamId, userIds: $userIds) {
    userId
    teamId
    maxClaim
    maxAuth
    source
  }
}`,
      { teamId: null, userIds: [] },
    ),
  },
  {
    code: 'T-0005',
    name: 'OPTIMA v2 - Assign Work Items',
    description: 'The only write. Assigns a batch of work items to one member.',
    access: 'WRITE',
    component: doc(
      'AssignWorkItems',
      `mutation AssignWorkItems($input: AssignWorkItemsInput!) {
  assignWorkItems(input: $input) {
    success
    message
    totalCount
  }
}`,
      { input: { assigneeId: '', workItemIds: [], workItemType: 'CLAIM_VALIDATION' } },
    ),
  },
];

/* ---- create or update ---- */

const existingFor = async (code) => {
  const d = await gql(
    `query($f: CortexToolFilterInput){ cortexTools(filter: $f, first: 20){ edges { node { id code } } } }`,
    { f: { code } },
  );
  return (d.cortexTools?.edges ?? []).map((e) => e.node).find((n) => n.code === code) ?? null;
};

/**
 * The organization whose API key calls the gateway. Resolved from the org
 * account in .env rather than hardcoded, so this works for whoever is set up:
 * that account sees exactly its own organization.
 */
const ORG_ID = await (async () => {
  const r = await fetch(CORTEX_LOGIN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: env.CORTEX_DEV_ORG_USERNAME,
      password: env.CORTEX_DEV_ORG_PASSWORD,
    }),
  });
  if (!r.ok) return null;
  const orgToken = (await r.json()).access_token;
  const g = await fetch(CORTEX_GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${orgToken}` },
    body: JSON.stringify({ query: '{ cortexOrganizations(first: 5){ edges { node { id name } } } }' }),
  });
  const node = (await g.json())?.data?.cortexOrganizations?.edges?.[0]?.node;
  if (node) console.log(`org:     ${node.id} (${node.name})`);
  return node?.id ?? null;
})();

const made = [];

console.log(`cortex:  ${CORTEX_GQL}`);
console.log(`optima:  ${OPTIMA_GQL}`);
console.log(`auth:    ${MODE === 'client' ? 'client_credentials via integration-token' : 'dev service account via the login API'}`);
console.log(APPLY ? 'mode:    APPLY\n' : 'mode:    dry run (pass --apply to write)\n');

for (const t of TOOLS) {
  const hit = await existingFor(t.code);
  if (!APPLY) {
    console.log(`  would ${hit ? `update ${hit.id}` : 'create'}  ${t.code.padEnd(8)} ${t.name}`);
    continue;
  }
  const input = {
    code: t.code,
    name: { display: t.name },
    description: { display: t.description },
    apiType: 'GRAPHQL',
    accessType: t.access,
    isActive: true,
    isPublic: false,
    // Required (Boolean!), and off on purpose: these are probe components on a
    // dev estate, so a health-check failure should not page anyone.
    notifyAdmin: false,
    tags: ['optima', 'allocation-v2'],
    graphqlApiComponent: t.component,
  };
  const d = hit
    ? await gql(`mutation($id: ID!, $input: CortexToolUpdateInput!){ cortexToolUpdate(id: $id, input: $input){ id code } }`, { id: hit.id, input })
    : await gql(`mutation($input: CortexToolInput!){ cortexToolCreate(input: $input){ id code } }`, { input });
  const out = d.cortexToolUpdate ?? d.cortexToolCreate;
  console.log(`  ${hit ? 'updated' : 'created'}  ${out.code.padEnd(8)} id=${out.id}`);
  made.push(out);
}

/**
 * Creating a tool does not let anyone call it. The gateway answers a key with
 * no grant `401 COMPONENT_UNAVAILABLE "Tool not found or access denied"` - the
 * same message it gives for a code that does not exist, so from the caller's
 * side a missing grant and a typo are indistinguishable.
 */
if (made.length && ORG_ID) {
  console.log(`\ngranting to organization ${ORG_ID}`);
  for (const t of made) {
    await gql(
      `mutation($input: CortexOrganizationAddRemoveInput!){ cortexComponentOrganizationAdd(input: $input) }`,
      { input: { componentType: 'TOOL', entityId: t.id, organizationIds: [ORG_ID] } },
    );
    console.log(`  granted  ${t.code}`);
  }
} else if (made.length) {
  console.log('\nNOT granted: no organization resolved from CORTEX_DEV_ORG_* - the gateway will 401.');
}
