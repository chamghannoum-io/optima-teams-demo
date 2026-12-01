# Auto-allocation v2 on Neurix

What the second-generation allocation engine looks like, what has to change in
GraphQL for it, and what is already standing up on Neurix.

Status as of 2026-11-18: **both workflows exist on Neurix as unpublished
drafts**, verified in the sandbox against captured production data, with the
commit step unreachable by construction. Nothing is live. Production still runs
the v1 n8n pair.

---

## 1. What "v2" means here

v1 is two n8n workflows on `instanceId e55337cd…`:

| | Workflow | n8n id | Nodes | State |
|---|---|---|---|---|
| Scheduler | RCM Auto Assign - Midnight Trigger | `VXsFcWmJMX2Xbaqu` | 3 | active |
| Engine | RCM Auto-Assignment | `2ng4b9uDsDHcnmn6` | 38 | active |

v2 replaces both. It is not a refactor of v1's matching: v1 parses a
comma-separated `tag` string per team, maps department names through a 42-entry
alias table, and ranks teams by a `priority-*` tag that is `99` on every team in
production, so it has never ranked anything. v2 asks each **group** whether it
accepts an item and takes the narrowest group that does.

The allocation model behind it is the one the business approved at round 5
(`CRITERIA-CONTRACT.md`): routing rules are `{dimension, operator, values}`
criteria over a dimension registry, a team filter is locked / a menu / absent,
and high cost is a group criterion rather than a policy.

**Ranking is deliberately unchanged** from v1 — `priority or value + ageDays ×
0.7`, claim value scaled to the run's p95 over a ≥5 sample. Changing the model
and the ranking in one step would make a bad night impossible to attribute.

### Why Neurix rather than n8n

Three reasons, in the order they matter:

1. **The v1 trigger carries a plaintext gateway API key in its node headers.**
   Neurix has a credential store, and the workspace already holds an `X-API-Key`
   credential. The port removes the key from the workflow body entirely.
2. Durable execution. v1 loops 43 facility × work-item-type batches through
   `splitInBatches`; a failure part-way leaves the night half-assigned with no
   record of where it stopped.
3. The workspace already runs Neurix for the resubmission estate, so this stops
   being the one pipeline on its own engine.

---

## 2. The shape on Neurix

Two workflows, in `Cham/Auto Allocate`, mirroring the v1 split so the scheduler
can be repointed without touching the engine.

| | Workflow | Neurix id | Nodes | Trigger | State |
|---|---|---|---|---|---|
| Scheduler | RCM Auto-Allocate v2 - Nightly | `ca6cf80d-ec9d-49f7-81b5-ca62dddc4a00` | 3 | Schedule | draft, **disabled, schedule paused** |
| Engine | RCM Auto-Allocate v2 - Engine | `ec195fbd-bcf9-482c-bb19-dc9f6d643a32` | 17 | Webhook | draft, unpublished |

> **A schedule does not wait for a publish.** `publish_workflow` governs the
> production *webhook*; every other trigger runs the latest saved version. So
> creating the Nightly with `scheduleCron` armed it immediately — its
> `nextFireTimes` read `2026-11-18T20:00:00Z`, midnight Dubai, on a workflow
> that had never been published and was meant to be a draft. It is now
> `enabled: false` with `schedulePaused: true`. Re-arming it is two deliberate
> calls, which is the right number for something that assigns work to people.

```
Nightly:  Every Midnight → Build Payload → Trigger Engine ─┐
                                                           ▼
Engine:   Webhook → extractInfo → T-0001 → Rank Items → Any items?
                                                          ├─ no ──→ Nothing To Do ─┐
                                                          └─ yes ─→ T-0002         │
                                                                    → Match Groups │
                                                                    → T-0003       │
                                                                    → T-004        │
                                                                    → Distribute   │
                                                                    → Commit?      │
                                           ┌──── true ───────────────┘             │
                                           ▼                      false            │
                                   Assign Batches                   │              │
                                   → Assign Loop ──body──→ T-0005   │              │
                                        │ done                      │              │
                                        └──────────→ Summarise ←────┘              │
                                                         └──→ Respond ←────────────┘
```

Seventeen nodes against v1's 38, and the whole of v1's `deptTagMap` /
`priority-*` / dual-distributor apparatus is gone.

### The commit gate is pinned off

`extractInfo` holds:

```js
const FORCE_DRY_RUN = true;
```

While that stands, `commit` is false whatever the caller sends, `Commit?` can
only take the dry path, and **`Step 4 - Assign` is unreachable**. The run still
does all the matching and distribution and returns the full summary; it just
writes nothing. Flipping that one line restores `body.dryRun` as the decider,
which is the n8n behaviour. `neurix-parity.test.mjs` asserts the shipped DSL
still has it pinned, so it cannot drift back on by accident.

### Where the source lives

The matcher is **not** reimplemented for Neurix. `standalone/workflow/match-groups.js`
and `distribute.js` — the same files `matcher-parity.test.mjs` and
`registry-parity.test.mjs` already cover — are dropped into the Neurix Code
nodes verbatim, behind a small adapter.

```
standalone/workflow/
  match-groups.js          shared, unchanged, runs on both engines
  distribute.js            shared, unchanged, runs on both engines
  neurix/
    adapter.js             the only thing that knows Neurix from n8n
    extract-info.js        Neurix-specific (see §4)
    rank-items.js          lifted from the n8n node
    summarise.js           lifted from the n8n node
    nothing-to-do.js       lifted from the n8n node
    assign-batches.js      Neurix-specific (see §4)
    build-neurix.mjs       generates docs/neurix/*.cortex.json
    neurix-parity.test.mjs both engines, same fixture, same answer
```

`npm test` now runs the parity test and `build-neurix.mjs --check`, so a node
body edited in one place and not rebuilt fails the suite rather than quietly
shipping two different matchers.

---

## 3. GraphQL: what has to change

Five gateway tools, unchanged in number and in auth convention from v1.

| Tool | Operation | Changes for v2 |
|---|---|---|
| T-0001 | `assignmentUnassignedEntities` | **`department` on 4 of 5 types** |
| T-0002 | `optimaTeams` | **criteria, registry, capacity, supervisors** |
| T-0003 | `usersWorkTypeAssignedCounts` | none |
| T-004 | `effectiveAssignmentSettings` | none (demoted to a fallback) |
| T-0005 | `assignWorkItems` | none |

Note T-004 is three digits. Every other tool is four. That is how it is
registered in the gateway and the engine resolves it from a lookup rather than
by pattern, so do not "fix" it.

### 3.1 T-0001 — `department` is missing on 32.5% of the queue

**This is the largest single blocker and it is a backend change, not a workflow
change.** Measured across the traced production run, 21,648 work items:

| Work item type | Items | Carries `department` |
|---|---|---|
| `CLAIM_VALIDATION` | 9,453 | yes, 25 spellings |
| `AUTHORIZATION_SUBMISSION` | 5,159 | yes, 24 spellings |
| `AUTHORIZATION_RESUBMISSION` | 131 | **none** |
| `CLAIM_SUBMISSION` | 6,905 | **none** |

7,036 items — 32.5% — arrive with no department, so a team routing on
DEPARTMENT cannot place any of them and they are reported unmatched every
night. v1 failed them the same way (`missing_department_on_dept_based_facility`),
so this is long-standing rather than a regression.

It is not a data problem. `department` is a column on the same entities these
queries already read; six projections simply do not select it. Full file-and-line
detail is in `BACKEND-CHANGES.md` item 1, including the warning that every
subsequent `row[N]` index in three service methods shifts by one — which is why
all three must move in one change.

```graphql
mutation ($input: UnassignedEntitiesInput!) {
  assignmentUnassignedEntities(input: $input) {
    branchId facilityId workItemType
    workItems {
      id priority encounterType claimStatus startDate net insurancePayer
      department          # ← present on 2 of 5 types today
    }
  }
}
```

`net` matters more than it used to: high cost is now a group criterion
(`ITEM_VALUE GREATER_THAN`), and `GREATER_THAN` rejects a missing or
non-numeric value. An item whose value never arrived falls to a group that is
not filtering on value rather than silently counting as cheap — correct, but it
means a null `net` is now a routing decision, not a cosmetic gap.

### 3.2 T-0002 — the real work

This is the operation the gateway component must be updated to run. It is what
`standalone/server.mjs` serves today and what the engine is built against.

```graphql
query ($filter: OptimaTeamFilterInput) {
  optimaTeams(filter: $filter) {
    id name active division encounterScope logicAxis facilityId
    criteria { dimension operator values locked }
    branches { id name healthLicense }
    uniformCapacity
    capacities { family limit allowExceed }
    groups {
      id name active specificity
      criteria { dimension operator values }
      effectiveCriteria { dimension operator values }
      workItemTypes encounterScope
      departments payers payerCatchAll claimStatuses
      members { id firstName lastName unavailableToday capacityOverride }
    }
  }
  allocationDimensions {
    code itemField matchMode coverageChecked sortOrder
    numeric unit numericOptions appliesToTypes
    aliases { from to }
  }
}
```

Field by field, what is new and why:

**`criteria { … locked }`** — the routing rule. `locked` is selected on the
**team's** criteria only; a group's criteria never carry it. It decides which
clause applies when both a team and a group constrain the same dimension, and
`mergeCriteria` takes the team's where it is set. A gateway that does not return
the field reads as `false` everywhere, which is the behaviour before locking
existed, so this needs no flag day.

> Fixed while writing this: `server.mjs` was not selecting `locked`, although
> `Criterion.locked` has been `Boolean!` in the schema since round 4 and
> `BACKEND-CHANGES.md` documents it as part of this contract. Behaviour was
> unaffected, because the engine prefers `effectiveCriteria` and the lock is
> already merged in server-side — but the file that is supposed to be the
> executable reference for this operation did not match the contract it defines.

**`effectiveCriteria`** — the team's and the group's rules already merged. The
engine prefers it and falls back to the v2 fields, which is what lets this land
without a flag day.

**`CriterionOperator` gains `GREATER_THAN`.** This is **the one part that is not
backward compatible.** A group says "high cost" as
`{dimension: "ITEM_VALUE", operator: "GREATER_THAN", values: ["10000"]}`. A
gateway that does not know the enum value cannot serialise the clause, so **it
has to land before any production team is configured with high cost.** Every
other change here degrades safely; this one does not.

**`capacities { family limit allowExceed }` and `uniformCapacity`** — capacity
is a team setting, written on the team's Rules step, so it travels with the
team. Reading it back from `effectiveAssignmentSettings` asks a second source
the same question, and that source applies one team's caps to every user in the
list without checking membership — a wrong `teamId` reads as zero capacity
rather than erroring. T-004 stays wired as a fallback.

**`supervisorIds` is deliberately NOT in this query.** It is a real schema
change the team entity needs — `RcmTeamV2.supervisorIds: [ID!]!`, with
`User.isSupervisor` derived rather than written, because today saving team B
sets that flag false and silently demotes the same person on team A, where the
only visible effect is that A's readiness issues stop reaching anybody
(`BACKEND-CHANGES.md` item 3). But the nightly engine has no use for it:
supervisors are added to every group, so they reach the matcher as ordinary
members, and supervisor alerting is a readiness concern the UI owns. Adding it
to the tool query would be a field fetched 365 times a year and never read.

**`members { … unavailableToday capacityOverride }`** — `unavailableToday`
matters for correctness, not display: the matcher drops those members before
building the pool, so T-0003 and T-004 are never asked about people who are
away. **In v1 nothing does this** — the workflow has zero references to
rotation or unavailability, so marking someone on leave does not stop the
nightly run assigning them work. An absent field reads as available, so an older
gateway degrades safely.

**`allocationDimensions`** — a second root field on the same document, fetched
once per run. This is what makes a new routing axis a registry row rather than a
schema change, a matcher change and a new wizard step. `numeric`, `unit`,
`numericOptions` and `appliesToTypes` are for the UI, not the matcher; an older
gateway omitting them degrades to the dimension not being offered in the editor.

The engine carries its own copy of the registry as a fallback, and
`registry-parity.test.mjs` fails if the two drift.

**`branches[].healthLicense`** is federated in from the platform service and is
not defined in Optima's own schema. Since `OPTIMA-4657` a branch can hold
several licences; the matcher already treats the facility gate as a list
membership test, so a `healthLicenses` array would be consumed correctly if the
platform starts returning one.

### 3.3 T-0003, T-004, T-0005 — unchanged

```graphql
query ($userIds: [ID!]!, $workItemTypes: [String!], $fromDate: String, $toDate: String) {
  usersWorkTypeAssignedCounts(userIds: $userIds, workItemTypes: $workItemTypes,
                              fromDate: $fromDate, toDate: $toDate) {
    userId assigned workItemType
  }
}

query ($teamId: ID, $userIds: [Long!]!) {
  effectiveAssignmentSettings(teamId: $teamId, userIds: $userIds) {
    userId teamId maxClaim maxAuth source
  }
}

mutation ($input: AssignWorkItemsInput!) {
  assignWorkItems(input: $input) { success message totalCount }
}
```

T-004 is now a **fallback**, not the source of truth, for the reason in §3.2.
It stays wired because it is still the only source when a member's caps come
from an assignment setting rather than from the team.

### 3.4 Summary of backend work

| # | Change | Owner | Blocking? |
|---|---|---|---|
| 1 | `department` on 6 projections + 3 service methods | Optima backend | Blocks 32.5% of routing |
| 2 | `GREATER_THAN` on `CriterionOperator` | Gateway (T-0002) | **Blocks any high-cost team** |
| 3 | T-0002 returns criteria + registry + capacity | Gateway (T-0002) | No — engine adapts |
| 4 | `RcmTeamV2.supervisorIds`, derive `User.isSupervisor` | Optima backend | No — correctness bug today |
| 5 | `unavailableToday` on members | Optima backend | No — degrades to "available" |

Only 1 and 2 gate anything. 3, 4 and 5 are each an improvement the engine
already tolerates the absence of.

---

## 4. What Neurix forced that n8n did not

Each of these was found by probing the live instance, and each fails
**silently** — the class of bug this engine specialises in.

**HTTP output is wrapped.** An `HttpRequest` node emits `{status, body}`, so
every tool response sits one level deeper than in n8n. Reading `$json.data`
gives `undefined`, which the matcher reads as "nothing matched" rather than as
a failure: a green nightly run that allocated nothing. `adapter.js` strips the
envelope, and a parity test asserts the bare sources genuinely cannot see
through it — if that test ever stops failing, the envelope changed.

**`Loop.over` takes a path, not an expression.** `{{ $node['dist'].map(…).filter(…) }}`
**passes validation** and then resolves to `null` at run time. That is why
`Assign Batches` exists: it collapses Distribute's per-assignee items into one
item carrying a list, which the loop addresses as
`{{ $node['batches'][0].json.batches }}`.

**An HTTP node may not fan out per item.** Given N input items it has been
observed making **one** request. Distribute emits one item per assignee — 15 in
the verification run — so a plain HTTP node there would have assigned the first
batch and reported success. Hence the `Loop` container, verified to fire T-0005
exactly 15 times for 15 batches.

**`$trigger` does not bind inside a Code node**, though `$('Node Name')` does.
The webhook item is read by name; its shape is `{body, headers, trigger}`,
which carries the same two fields the n8n node read, so `extractInfo` ports
almost unchanged.

**No `$today`.** n8n's Luxon helpers do not exist, so the T-0003 window is
computed in `extractInfo` and read as a plain string.

**Request bodies are sent raw.** `bodyContentType: 'raw'` with the JSON built in
a Code node, rather than an object assembled from an expression. Interpolating
an object into a JSON body leaves it to the engine whether the result is an
object or its stringification, and this is a nightly job nobody is watching.

**The sandbox stubs every outside call.** `platform.test_workflow` is a real
execution in which no HTTP request leaves the box, which is why the engine could
be verified end to end against production-shaped data without touching
production. A `COMPLETED` sandbox run means the graph held together, **not**
that anything was called.

---

## 5. What is verified, and what is not

Verified in the Neurix sandbox against the captured production fixture
(`docs/n8n-fixture-payload-v3.json`, trimmed to 220 items to fit the 64 KB
per-node stub cap):

| | |
|---|---|
| Engine run | COMPLETED, 823 ms, no failed node |
| Totals | **220 ranked · 152 matched · 152 assigned · 68 unmatched · 0 overflow** |
| Distribution | 15 assignee batches across 41 members |
| Gate | `commit=false`, `forcedDryRun=true`, T-0005 never reached |
| Commit path | proved separately: gate open → **15 T-0005 calls for 15 batches** |
| Parity | the n8n sources, same fixture, give **identical** totals, the same assignee for every item, and the same rejection reason for every unmatched item |
| `npm test` | 59 matcher · 28 distribute · 29 parity · 28 model · 19 availability · 7 neurix-parity · smoke green · 59 documents valid · both workflow builds in sync |

### The live smoke test: reachable, not authorised

Run `39dea290-ec11-4bcd-aa2f-8bc5bb0f784d`, PRODUCTION mode, dry-run gate
pinned, window 2026-11-16 → 2026-11-19:

```
status : FAILED after 122 ms
failed : t1  —  HttpRequest: request failed with HTTP 401
```

**That 401 is good news and bad news in one line.**

- Good: it is an HTTP *response*, not a connection error. The SSRF allowlist,
  DNS, TLS and routing to `api.uae.iohealth.com` all work from Neurix. The one
  piece of §5 that could not be reasoned about is now settled.
- Bad: the `X-API-Key` credential (`01be7175…`) is not accepted by the gateway.

The cause is in the credential, and it cannot be diagnosed from here: the MCP
server returns credential metadata only, never the value or the header name,
by design. **This is a human step in the Neurix UI**, Settings → Credentials:

1. Confirm the credential's header name is exactly `X-API-Key`.
2. Confirm its value is the gateway key for this tenant. The v1 midnight
   trigger holds a key that production is using successfully tonight, so the
   two can be compared — and that key should be rotated afterwards regardless,
   since it has been sitting in plaintext in a workflow body.

Nothing in the engine changes either way. The DSL references the credential by
id; fixing the credential fixes the run with no redeploy.

**Still not verified, pending that:**

- The *shape* of the live gateway's responses. Everything in §3 is derived from
  the schema, the contract and the captured production fixture, not from a
  successful live call. The first green run is also the first confirmation that
  T-0002 returns `criteria` / `allocationDimensions` at all — and if it does
  not, the engine's legacy adapter takes over and the run still works, which is
  exactly what that adapter is for.
- Behaviour at full production volume — see §6.
- The `Nightly` workflow has never run. Its `Build Payload` node reads a
  workspace variable `rcm_allocate_engine_url` that **does not exist yet**, so
  as it stands it would POST to an empty URL and fail. That variable has to be
  set to the engine's webhook URL before the scheduler is any use — which is
  also why its one accidental armed night would have been noisy rather than
  harmful.

---

## 6. Known gaps and phase 2

**Volume.** The engine is a single pass over the whole estate: 5 tool calls and
5 Code nodes regardless of item count, which is history-friendly in step count
but not in payload size. The captured T-0001 response alone is 6 MB, and
Temporal terminates oversized runs **cleanly, with no error and no failed
node** — the absence of an error is the tell. The verification above used 220
items; production is 21,648.

The agreed plan is single-pass now, chaining later: get the port verifiable
against the known-good n8n numbers first, then split into one run per facility
chained by webhook, each with a small history. **Do not enable the nightly
schedule against the full estate before that lands**, or the first failure mode
will be a run that disappears without a message.

**T-0005 fan-out at scale.** The Loop fires one assign call per assignee batch
sequentially. 22 batches in the full n8n replay is fine; it is worth re-checking
if group counts grow.

**The v1 key is still live.** `RCM Auto Assign - Midnight Trigger` carries a
plaintext `X-API-Key` in its node headers. The file is gitignored and untracked,
so it never reached git history, but it is in the working tree and in the n8n
instance. It should be rotated, not merely replaced — the v2 engine not using it
does not un-expose it.

**Encrypted Neurix variables are readable from Code nodes.** `ctx.__vars__`
returns workspace variables including ones marked encrypted, in plaintext, to
any Code node. Two SGH credentials are exposed this way to anyone with
`workflow:edit`. The allocation engine does not read them and does not need to,
but it is worth raising with whoever operates the instance, and treating those
two as disclosed.

**The demo still looks better than production**, and the gap is §3.1.

---

## 7. Running it

```bash
# regenerate the DSL from the shared sources
cd standalone && node workflow/neurix/build-neurix.mjs

# prove both engines still agree
node workflow/neurix/neurix-parity.test.mjs

# everything
npm test
```

`docs/neurix/*.cortex.json` import directly in the Neurix UI and are the exact
DSL pushed over MCP.

To exercise the phase-2 T-0002 shape without touching the gateway, point the
engine at the local stand-in by sending `gatewayBaseUrl` in the webhook body:

```bash
cd standalone && node server.mjs      # serves all five tools at /api/tool/:code
```

**Before anything goes live**, in order: a single real `dryRun` run to prove
gateway reachability → read the summary → flip `FORCE_DRY_RUN` → publish →
activate the schedule. Each step is reversible on its own; done together they
are not.
