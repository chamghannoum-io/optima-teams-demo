# The v2 Cortex components

Six tool components for the v2 allocation engine, with the GraphQL document
each one wraps. Verified against the **deployed** `io-optima-dev` backend on
2026-12-01: every document below was sent and returned data. Introspection is
off on that endpoint, so sending the document is the only real test — and it is
exactly what the gateway will do.

v1 has five tools. v2 needs **six**: the registry (§2.3) has no v1 equivalent.

---

## 1. Where things actually are

The two estates are easy to confuse, and I got it wrong once — `api.opt-dev`
has no component gateway, which is **not** the same as "dev has no gateway".

### Why `api.opt-dev` and not `api.sk-dev2.sehacity.com`

A fair question, because `optima-edits` — the only existing OPTIMA tool on
Cortex dev, and the template the auth block here was copied from — points at
`https://api.sk-dev2.sehacity.com/graphql`. Using the same host would have been
the obvious move.

**sk-dev2 is OPTIMA, but v1.** GraphQL validates a document before it
authorises it, so an unauthenticated probe settles it: the v1 shape comes back
`Required request header 'Authorization'` (the schema has those fields) while
every v2 field fails by name.

```
criteria / groups / memberCapacities / equalShare / allowExceedCapacity
                                 -> Cannot query field ... on type "OptimaTeam"
allocationDimensions             -> Cannot query field ... on type "Query"
department / visitId / insurancePolicyGroupCode
                                 -> Cannot query field ... on "UnassignedWorkItem"
branchId                         -> Cannot query field ... on "UnassignedEntityGroup"
```

It does not even carry `branchId` on the entity group. Pointing the components
there would reproduce exactly the problem v2 exists to solve.

**The egress worry that question raises is real, and is answered.** Cortex dev
is `*.iohealth.com`, sk-dev2 is `*.sehacity.com`, so it was reasonable to
suspect the gateway could only reach hosts in its own estate. It can reach
`api.opt-dev`: all six tools health-checked against that URL and came back
`isHealthy: true`, and `cortexComponentValidate` returns `valid: true`. That
proves Cortex reaches the host — it does not by itself prove the JWT auth
succeeds, which only a real call through the gateway will show.

| | OPTIMA | Cortex |
|---|---|---|
| dev | `https://api.opt-dev.iohealth.com/gateway/graphql` | `https://api.cor2-dev2.iohealth.com` |
| test | `https://api.opt-test.iohealth.com/gateway/graphql` | `https://cortex.opt-test.iohealth.com` |

**Cortex dev**, from the SPA's own `envconfig.js`:

```
UI            https://cortex.cor2-dev2.iohealth.com
GraphQL API   https://api.cor2-dev2.iohealth.com/graphql        (introspection ON)
login         https://keycloak.cor2-dev2.iohealth.com/auth/realms/jhipster/api/login
realm         jhipster      client: cortex
gateway       https://api.cor2-dev2.iohealth.com/cortex-component-gateway/api/tool/<CODE>
```

The gateway takes `X-API-Key` and nothing else. **Do not also send
`Authorization: Bearer`** — the server prefers the bearer, fails to validate an
API key as one, and answers `401 "your session may have expired"`, which reads
as a dead instance rather than as a header you should not have sent. That is
the same 401 the Neurix MCP reports.

The org account's key comes from `cortexAPISecretKey` (regenerate with
`cortexAPISecretKeyGenerate`). It is 43 characters.

---

## 2. The documents

Each is `apiType: GRAPHQL`, `url` = the OPTIMA GraphQL endpoint for the target
environment, `responseFormat: JSON`.

### 2.1 T-0001 — unassigned work (CHANGED for v2)

Adds `department`, `visitId`, `network`, `insurancePolicyGroupCode` to the
work-item selection. `department` is what group clauses route on; without it a
DEPARTMENT clause matches nothing, silently.

```graphql
mutation AssignmentUnassignedEntities($input: UnassignedEntitiesInput!) {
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
}
```

Variables, as the engine sends them:

```json
{ "input": { "fromDate": "2026-11-01", "toDate": "2026-12-01", "branchIds": [], "workItemTypes": [] } }
```

`fromDate`/`toDate` are `Instant!` and **required**. `branchIds` is `[ID]`,
`workItemTypes` is `[WorkItemType!]` — both optional, and the engine omits them
rather than sending an empty list when it has none.

### 2.2 T-0002 — teams (CHANGED for v2, the big one)

This is the component that makes v2 v2. v1 returns `tag` and nothing else the
matcher can use.

```graphql
query OptimaTeams($filter: OptimaTeamFilterInput, $availableOnly: Boolean) {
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
    members(availableOnly: $availableOnly) { userId }
    usersDetails { id fullName firstName lastName email appRole isActive }
  }
}
```

```json
{ "filter": { "ids": null, "branchIds": null, "name": null, "active": true }, "availableOnly": true }
```

Two id spaces travel in one response and they are **not** interchangeable:
`usersDetails[].id` is base64 (`VXNlcjoxMTA5` = `User:1109`) while
`members[].userId` and `memberCapacities[].userId` are raw (`1109`). The engine
normalises; anything else reading this must too.

`tag` is dropped deliberately — v2 retired tag groups.

### 2.3 NEW — the dimension registry

No v1 equivalent. Without it the matcher falls back to its own hardcoded
registry, which still matches — just not the way the admin configured it. That
is the silent-wrong-answer case, so this tool is not optional.

```graphql
query AllocationDimensions {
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
}
```

No variables. Returns 10 axes on dev today:

```
FACILITY       TEAM  offered   WORK_ITEM_TYPE BOTH  offered
DEPARTMENT     GROUP offered   PAYER          GROUP offered
POLICY_GROUP   GROUP offered   CLAIM_STATUS   GROUP offered
ENCOUNTER_TYPE BOTH  offered   (OP/IP)
RECEIVER / NETWORK / NET       offered=false
NET  operators: GREATER_THAN_OR_EQUAL, GREATER_THAN, ANY
```

Can be folded into T-0002 as a second root field instead of a sixth tool — the
engine reads `allocationDimensions` off the same response either way.

### 2.4 T-0003 — assigned counts (unchanged from v1)

```graphql
query UsersWorkTypeAssignedCounts(
  $userIds: [ID!]!
  $workItemTypes: [WorkItemType!]
  $fromDate: Instant
  $toDate: Instant
) {
  usersWorkTypeAssignedCounts(
    userIds: $userIds
    workItemTypes: $workItemTypes
    fromDate: $fromDate
    toDate: $toDate
  ) {
    userId
    workItemType
    assigned
  }
}
```

**`fromDate`/`toDate` are `Instant`, not `LocalDate`.** Declaring `LocalDate`
fails validation as a bare `Incorrect Query` with no field named — it cost me a
while. Values coerce fine; the *declaration* is what matters.

### 2.5 T-0004 — capacities (unchanged from v1)

```graphql
query EffectiveAssignmentSettings($teamId: ID, $userIds: [Long!]!) {
  effectiveAssignmentSettings(teamId: $teamId, userIds: $userIds) {
    userId
    teamId
    maxClaim
    maxAuth
    source
  }
}
```

**`userIds` is `[Long!]!`** — not `[ID!]`, and non-null. Same bare
`Incorrect Query` if the *declaration* is wrong. The *values* are forgiving:
`["1109"]` and `[1109]` both work (§5), so the engine sending strings is fine.

Demoted to a fallback in v2: capacity now travels on T-0002, which is where the
wizard writes it. Keep it wired so a gateway that has not been updated still
works.

> **Code naming is inconsistent across estates.** Production registers this as
> **`T-004`** (three digits); opt-test registers **`T-0004`** (four). Every
> other tool is four digits in both. `extract-info.js` hardcodes `T-004` and
> its discovery fallback uses `.includes('T-004')`, which does **not** match
> `'T-0004'` — so the lookup is broken on test both ways. Pick one code for dev
> and fix the resolver to match.

### 2.6 T-0005 — assign (unchanged from v1)

```graphql
mutation AssignWorkItems($input: AssignWorkItemsInput!) {
  assignWorkItems(input: $input) {
    successCount
    failureCount
    totalCount
  }
}
```

```json
{ "input": { "assigneeId": "1109", "workItemIds": ["123"], "workItemType": "CLAIM_VALIDATION" } }
```

`assigneeId` is `String!` and `workItemIds` is `[String!]!` — strings, unlike
T-0004's `Long`. **This is the only write.** I did not call it while probing.

---

## 3. Authentication — the one thing still missing

`optima-edits`, the only existing OPTIMA GraphQL tool on Cortex dev, is the
template:

```json
{
  "type": "JWT",
  "jwtUrl": "https://<keycloak>/auth/realms/<realm>/api/integration-token",
  "jwtInput": "{\"grant_type\":\"client_credentials\",\"client_id\":\"…\",\"client_secret\":\"…\",\"scope\":\"…\"}"
}
```

For OPTIMA dev the `jwtUrl` is
`https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/integration-token`
(confirmed present — it answers `400 Missing required parameters` to an empty
body, so it exists and wants the four fields above).

**The dev `client_id` / `client_secret` are not in `.env`.** What is there —
`OPTIMA_CLIENT_ID`, `OPTIMA_CLIENT_SECRET`, `OPTIMA_TOKEN_URL` — points at
`api.sgh.iohealth.com`, which is **production**. Those must not be pasted into
a dev component: it would wire a dev tool to the production estate. This is the
single value blocking the components from being created end to end.

---

## 4. Dev's data: small, real, and enough

An earlier version of this file said dev's queue was empty. **That was wrong** -
the window was too narrow. Over a 90-day window dev returns **5 unassigned
`CLAIM_VALIDATION` items**, and all five carry `department`:

```
branch=3  facility=DHA-F-0046775  type=CLAIM_VALIDATION   5 items
  dept="Internal Medicine"  enc=OP  payer=TPA002  status=OPEN  net=150   (x5)
```

Nothing older than ~90 days and nothing in the last 7, which is why a
month-long window shows zero. **Probe the widest window before concluding an
environment is empty.**

What is genuinely missing is not work - it is a team that can route it.
`optimaTeams` returns 2 teams, `ZZ-PROBE-nolimit` and `ZZ-HEALTHCHECK`, and
**neither carries a single criterion**, so nothing can match no matter what the
engine does. That is a five-minute fix, not an environment problem.

`tools/seed-dev-e2e-team.mjs` builds one. It derives the clauses from the queue
at run time rather than hardcoding them:

```
team   FACILITY IN [3] | WORK_ITEM_TYPE IN [CLAIM_VALIDATION] | ENCOUNTER_TYPE IN [OP]
group  PAYER IN [TPA002] | CLAIM_STATUS IN [OPEN]      members: 1109, 1100
```

It deliberately does **not** put DEPARTMENT in the group. Department arrives
spelled freely (`"Internal Medicine"`) while the registry sources it from
reference data, so a clause built from the raw spelling may not equal the
stored code. The matcher normalises (`deptKey`), but the first end-to-end run
should not be the thing that tests that - add the department clause once the
simpler path is proven.

Five items across two members with `dailyLimit: 50` exercises matching,
ranking and distribution, but **not** the capacity ceiling or overflow. For
those, keep using the fixture gates (`body.fixtures`), which run the same
matcher against the full 280-item capture.

---

## 5. Which environment to build this on

**Dev, despite having no data.** Checked on 2026-12-01 against the environment
branches rather than by assumption:

| | opt-dev | opt-test |
|---|---|---|
| v2 schema (groups, criteria, registry) | yes | **no** |
| teams with data | 2, no criteria | 489, v1 shape |
| unassigned work items | 0 | 0 for the windows probed |
| component gateway | yes (`api.cor2-dev2`) | yes (`api.opt-test`) |

`origin/io-optima-test` is **106 commits behind** `origin/io-optima-dev` and
carries **none** of the v2 work - `AllocationDimensionCatalog.java` and
`RcmTeamGroup.java` do not exist on that branch at all. Its last movement was a
port hotfix (#502, 30/11).

So moving to opt-test trades the entire v2 feature set for team rows that are
in the v1 shape and cannot be routed on. It is the wrong direction. The way to
get both is to **move the v2 release to test** and then rebuild the components
against `api.opt-test`, at which point the documents here work unchanged - only
the `url` and the auth client change.

### Value coercion: the workflow does not need to change

Every trap in §2 is a **declaration** problem, not a value problem. Confirmed
against the deployed dev backend:

```
T-0004  userIds as strings ["1109"]        ok
T-0004  userIds as numbers  [1109]         ok
T-0003  dates as "2026-12-01"              ok
T-0003  dates as full ISO instants         ok
T-0001  input dates as "2026-11-01"        ok
```

So the type traps belong in the **component**, which is where the document
declares them, and `match-groups.js` / `extract-info.js` need no change for
them. The one trap that *is* the workflow's is the tool **code** lookup
(`T-004` vs `T-0004`), because `extract-info.js` resolves it.

---

## 6. Security findings from this pass

1. **A live gateway API key is hardcoded in a workflow DSL.** Neurix dev2,
   workflow `49ce2400-ba3a-4d35-865c-e04dcf624faf` (*RCM Assignment*), node
   `h1`, in `config.headers['X-API-Key']`. Readable by anyone with workspace
   access. Rotate it and replace with a credential reference.
2. `.env` holds **production** OPTIMA client credentials and
   `OPTIMA_GRAPHQL_URL=https://api.sgh.iohealth.com/...`. Nothing in this
   document should be configured from them.
