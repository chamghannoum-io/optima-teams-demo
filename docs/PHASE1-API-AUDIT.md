# Phase 1 API surface audit

Every acceptance criterion of the 15 stories under [OPTIMA-5496](https://app.clickup.com/t/1amdj41kvdg),
mapped to the mutation or query that serves it, with the ones that have no server-side home listed.

Done 27/11/2026, against `optima-suite@io-optima-dev`. This is the pass that was missing from the
original plan: that plan went from acceptance criteria to *what fields the data model needs*, and
never asked the inverse — which criteria have nothing behind them.

Method: enumerated every `Query` and `Mutation` field in `services/core/src/main/resources/schema`,
then read each criterion against it, following the resolver into the service where a field's
existence did not prove it worked.

---

## 1. The engine is not in `services/core`

The single biggest correction. `assignmentAutoAssign` does no allocating:

```java
// AssignmentAutoAssignService.autoAssign
responsePayload = cortexClient.callAgent(requestPayload, cortexConfig.getAutoAssignEndpoint());
```

`auto-assign-endpoint: /A-00001` — a Cortex/Neurix agent. Core validates scope, serialises the
input, calls out, and logs the result.

So everything AA-US-007, 010, 012 and 013 specify about *how work is matched and spread* is
**workflow** work, not core backend work. Core's only job there is to expose the data the agent
reads and the mutations it calls back into.

**My `BACKEND-REMAINING.md` listed seven items as "blocking the engine" in core.** They are not
core items. Of them, only the data side was ever core's, and that is done: criteria and groups,
capacity, `visitId`, `serviceDate`, `readyForSubmissionAt`, `insurancePolicyGroupCode` are all
served today, verified live on dev.

## 2. Already built — I had listed it as missing

**AA-US-008 (Review allocation and workload)** was in my plan as "not started, not scoped". It is
substantially built. Nine queries exist:

```
queueDashboardTopCounts · queueDashboardAssignmentOverview · queueDashboardMemberView
queueDashboardTeamMemberGrid · queueDashboardFacilityFinancialBreakdown
queueDashboardClaimsAging · queueDashboardAuthorizationAging
queueDashboardClaimsOverduePending · queueDashboardAuthOverduePending
```

`QueueDashboardMemberRow` already carries per-member assigned / completed / overdue counts per work
item type, and `QueueDashboardPerformanceInsight` carries `avgTatSeconds`, `slaCompliance` and
`slaBreaches` — which is most of the story's SLA section. `QueueDashboardFilterInput` filters by
date, team, branch and work item type, covering the date-filter criteria.

Two pieces of it are genuinely missing; see gaps 5 and 6.

**AA-US-009 (Reassign work)** is complete, including the audit requirement. `AssignmentActivity`
records `performedBy`, `actionTimestamp`, `oldAssignee`, `newAssignee`, `reassignmentReason` and
`notes` — who, when, from whom, to whom, why. `ReassignmentReason` covers the story's list
(`URGENT_TURNAROUND` ≈ TAT, `CODER_CAPACITY_IS_REACHED`, `CODER_ON_LEAVE_UNAVAILABLE`, `OTHER`).

---

## 3. Gaps — criteria with no server-side home

| # | Story | Criterion | State |
|---|---|---|---|
| 1 | AA-US-001 | "Name: mandatory and **unique**" | No check in `RcmTeamServiceImpl`, no unique constraint on `rcm_team.name`. (There was once one on `tag`; it was dropped in `20260402160000`.) |
| 2 | AA-US-002 | High cost "at or above the amount **maintained separately** (AED 3,000)" | No such setting exists anywhere — `grep -i highCost` returns nothing. Our model expresses high cost as a per-group `NET > 3000` criterion, which puts the threshold in every group instead of one place. The story wants one maintained amount. |
| 3 | AA-US-005 | Filters: description search, Work item type, Department, Payer, Claim status, Policy group, Members — and matching when **the team's own *or group's* filters** include the value | `OptimaTeamFilterInput` has only `ids, name, tag, active, branchIds, vendorId`. |
| 4 | AA-US-006 | "Yes removes the team and its groups" | **No `optimaTeamDelete` mutation.** |
| 5 | AA-US-008 | "True when assigned count exceeds the member's declared daily capacity" | `QueueDashboardService` line 434: `.isOverlimit(false)` — **hardcoded**. The field ships documented as working and never computes anything. Now that teams carry a real `dailyLimit`, it can be. |
| 6 | AA-US-008 | Load against **both** limits: "120 / 180 visits and 210 / 250 bill numbers" | `QueueDashboardMemberRow` counts assignments only. No visit count, and no limits returned at all. |
| 7 | AA-US-008, 010, 015 | "Show payers / payer + policy group combinations **not assigned to any member**" | No coverage query of any kind. |
| 8 | AA-US-015 | "Policy group selectable only after a payer, listing **only that payer's** policy groups" | No query serves a payer's policy groups. `AllocationDimensionCatalog` marks `POLICY_GROUP` free text for exactly this reason. |
| 9 | AA-US-015 | "Warn … if the same payer + policy group is selected in two groups of the same team" | No such validation. |
| 10 | AA-US-003 | Clearing a visit limit | `applyCapacity` writes `dailyVisitLimit` only when non-null, so null means "keep". A user who blanks the field sees the old value return. Found by the edit-drawer work. |
| 11 | AA-US-003 | "mandatory unless Equal share is on" | The API accepts a create with no limit. Written and tested on `feature/OPTIMA-5499-require-limit-on-create`; **held 27/11** as a breaking API change pending Ransiki. |

Gaps 1, 4, 5, 9, 10 are small and self-contained. Gaps 2, 3, 6, 7, 8 each need a decision before
they can be built.

## 4. What the audit did not cover

- **Phase 2 stories** (AA-US-011 Medical Coding IP, AA-US-014 Resubmission) were read but not
  mapped; they are out of scope and some of their needs (equal share, visit atomicity) are already
  satisfied by Phase 1 work.
- **UI-only criteria** — warnings, disabled Next buttons, confirmation dialogs, notification text —
  were not counted as gaps. They need no server-side home.
- **Whether a field returns the *right* value.** This is an existence-and-wiring audit. Gap 5 was
  caught because the resolver was read, not because the field was absent; there may be more stubs
  like it that reading every resolver would find.

## 5. Open questions the stories themselves raise

Carried from the stories, still unanswered, and all blocking engine behaviour rather than core:

- **AA-US-007**: how is a member's own facility set? *(Answered from the code: `User.defaultBranch`,
  a real federated FK — needs no backend work. Worth confirming with Moath that this is the field
  SGH actually populates.)*
- **AA-US-007**: should the date the claim was received in OPTIMA be used, rather than service date,
  to honour SGH's D-2 practice?
- **AA-US-007 / 010**: are unfinished OP coding claims added on top of the next day's limit, as for
  submission?
- **AA-US-008 / 009**: can team members pick up unallocated items themselves, or supervisors only?
- **AA-US-009**: should Team Leads have the same reassignment rights as supervisors?
- **AA-US-012 / 013**: facilities with no named submission officer (Ajman, Sharjah OP; Sharjah IP) —
  who covers them?


---

# Addendum — what the Neurix engine already does

Read 27/11 from `docs/neurix/RCM Auto-Allocate v2 - Engine.cortex.json` (the Neurix MCP is not
connected this session — it failed at startup with `Missing environment variables: NEURIX_API_KEY`).

Nodes: `Webhook → extractInfo → Step 0 Unassigned Items → Rank Items → Step 1 Get Teams →
Match Groups → Step 2 Assigned Counts → Step 3 Capacities → Distribute → Commit? →
Assign Batches → Assign Loop → Step 4 Assign → Summarise → Respond`.

## Already built in the engine — my plan said core had to build these

**`effectiveCriteria` and `specificity` exist.** `Match Groups` has both:

```js
function mergeCriteria(team = [], group = []) {
  const locked = new Set(team.filter((c) => c.locked).map((c) => c.dimension));
  // team clause first, group narrows it, unless the team locked that dimension
}
function specificityOf(criteria) {        // constrained * 1000 + narrowness
  narrowness += c.operator === 'NOT_IN' ? 1 : Math.floor(100 / c.values.length);
}
```

That is exactly the contract item 1 of `BACKEND-REMAINING.md` asked core to add. **Core does not
need it** — the engine derives both from `team.criteria` and `group.criteria`, which core already
serves. That plan item is void.

**Cross-group overflow is half built.** `Distribute` carries `groupFallbacks` — when the winning
group has no capacity, the item falls through to the next narrowest group that also accepted it.
The *other* direction the BRD asks for (fill a member from other groups when their own group has
too few items) is not implemented.

**Least-loaded is better than the BRD asks.** It sorts on *utilisation*, not raw count, with a
stated reason: a member capped at 200 and one capped at 50 both holding 20 items are not equally
busy. Claim value priority is in `Rank Items` (`valueScore` scaled to the run's p95, plus age).

## The real integration gap: our field names are not the ones the engine reads

`Match Groups` builds each assignment from the team as T-0002 returns it:

| Engine expects | Core serves today | |
|---|---|---|
| `team.criteria[] {dimension, operator, values, locked}` | identical | ✅ |
| `group.criteria[]` | identical | ✅ |
| `team.uniformCapacity` | identical | ✅ |
| `team.capacities[] {family, limit, allowExceed}` | `dailyLimit`, `dailyVisitLimit`, `allowExceedCapacity` | ❌ shape mismatch |
| `group.members[].capacityOverride` | `team.memberCapacities[] {userId, dailyLimit, dailyVisitLimit}` | ❌ shape + location mismatch |
| — | `equalShare` | ❌ engine never reads it |

So OPTIMA-5499 is **not** reaching the engine. `capOf()` falls back to T-004's
`effectiveAssignmentSettings` (`maxAuth` / `maxClaim`) — the v1 `assignment_setting` path — for
every team, because `team.capacities` is never populated.

Either core derives a `capacities`-shaped field, or the T-0002 gateway tool maps ours. That is a
decision, not a task; the gateway is probably the right place, since the shape is the engine's.

## Still missing in the engine, for Phase 1

1. **Visit limit and visit atomicity.** `capOf` knows two families, AUTH and CLAIM, and counts
   items. There is no visit count and no grouping of a visit's bills onto one coder. `visitId` is
   served by core (#383) and unused.
2. **Equal share.** Not implemented anywhere. Both Phase 1 submission teams (AA-US-012, 013) are
   equal share, so neither can run correctly today.
3. **Allocation date by work item type.** `Rank Items` ages every item off `w.startDate`. The
   type-specific dates AA-US-007 requires — service date for OP coding, ready-for-submission for
   submission — are served by core (#382, #383) and not read.
4. **Carry-forward of unfinished work**, and adding it on top of the next day's allocation.
5. **Own facility first.** `FACILITY` is a matching dimension, but nothing orders a member's own
   facility ahead of others or releases spare capacity to other facilities.

## And the engine cannot commit

```js
const FORCE_DRY_RUN = true;   // extractInfo
```

`Commit?` can only take the dry path and `Step 4 - Assign` is unreachable whatever the caller
sends. Deliberate, and documented in the node. Nothing will be allocated for real until it is
flipped — worth knowing before anyone concludes from a quiet night that the engine ran.
