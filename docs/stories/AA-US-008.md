# AA-US-008 — Review allocation and workload

Audit of [OPTIMA-5504](https://app.clickup.com/t/1amdj41kvmb) against the running build, 2026-11-30.

**What was tested.** Shipped app on `http://127.0.0.1:5182` against `io-optima-dev`, source
`C:\Users\ChamGhannoum\Desktop\optima-suite` at **`923d08f1`** (branch `io-optima-dev`).
Prototype on `http://127.0.0.1:5190`, source `C:\Users\ChamGhannoum\Desktop\auto-allocate-optima\standalone`.
Live API `https://api.opt-dev.iohealth.com/gateway/graphql` as `rcm.super.test@iohealth.com`.

> **Re-audit note.** The first pass ran against a checkout pinned at PR #457, 15 commits behind dev —
> before **#460 (`feat/optima-5504-allocation-dashboard`)**, the story's own implementation. On that
> build `/master-data/teams/dashboard` rendered the literal string `Not Found`. The checkout was
> refreshed to `923d08f1` mid-audit and **every UI verdict below was re-taken against the refreshed
> app**. Verdicts that changed are listed in [What the refresh changed](#what-the-refresh-changed).

Already settled, not re-derived: `docs/PHASE1-AXES.md`.

---

## Verdict table

| # | Criterion | Verdict | Evidence observed |
|---|---|---|---|
| **Allocation view with date filter** | | | |
| 1 | The view is on Master Data > Teams – Dashboard | **Pass** | `/master-data/teams/dashboard` renders. Sidebar reads `Teams` `Teams Dashboard`; breadcrumb `Master Data / Teams / Teams – Dashboard`; H1 `Teams – Dashboard`, subtitle `REVIEW A DAY'S ALLOCATION: WHO HOLDS WHAT, HOW IT IS AGEING, AND HOW IT SITS AGAINST CAPACITY.` Screenshot `shots/60-alloc-dashboard.png` |
| 2 | Always shows the date the allocation is for, defaulting to today | **Pass** | DOM on load: `ALLOCATION FOR` / `Monday, November 30, 2026` with a `Today` badge. Date bar is always on screen (`allocation-date-bar.tsx`, rendered first by `allocation-dashboard-view.tsx`) |
| 3 | Supervisor can change the date to a previous day | **Pass** | Set the picker to `25/11/2026`; header became `Wednesday, November 25, 2026` and the three queries refired with `filter.fromDate=2026-11-24T20:00:00.000Z`. Body then read `No allocation for this date`. `maxDate={today}` blocks future dates. Screenshot `shots/62-prev-day.png` |
| 4 | Shows which member each item is allocated to, **by team and group** | **Fail** | Two separate misses. (a) The table shows per-member *counts*, never the items — columns are `MEMBER ASSIGNED PENDING COMPLETED OVERDUE WORKLOAD AGAINST CAPACITY`; there is no item list and no drill to one. (b) There is **no team and no group dimension on the page at all**: `allocation-dashboard-view.tsx` mounts `QueueDashboardFilterProvider` but never renders `QueueDashboardFilterBar`, so nothing sets `teamIds`, and no field, column or group-by exposes a group. Observed rows were every member in the vendor |
| 5 | Figures refresh each time the view is opened | **Pass** | All four queries declare `fetchPolicy: "cache-and-network"` (`allocation-dashboard-view.tsx:35,39,43,48`). Clicking `Refresh` refired `QueueDashboardTeamMemberGrid, QueueDashboardClaimsOverduePending, QueueDashboardAuthOverduePending` |
| **Member summary** | | | |
| 6 | Per member: Assigned today, Pending, In progress, Completed | **Partial** | Three of four. Header row observed: `MEMBER / ASSIGNED / PENDING / COMPLETED / OVERDUE / WORKLOAD AGAINST CAPACITY`. **In progress is absent**, and the build says so itself — footnote rendered under the table: `In progress is not reported per member by the team grid; open a member from the RCM dashboard to see their work-in-progress breakdown.` |
| 6a | *(known finding)* "In progress" not exposed by any query — **still true** | **Confirmed** | Re-probed the live API against the current schema: `queueDashboardTeamMemberGrid { userId inProgress }` → `{"errors":[{"message":"Incorrect Query","extensions":{"code":"GRAPHQL_VALIDATION_FAILED"}}]}`; same for `{ pending }`. Control with the real fields succeeds. `queueDashboardMemberView` carries no in-progress field either. The row now does carry `visitsAssigned dailyBillLimit dailyVisitLimit` — those were added by #460; `inProgress` and `pending` were not |
| 7 | Pending = allocated, **not started** | **Fail** | Pending is derived as `Math.max(0, totalAssigned − completed)` — `allocation-member-table.tsx` pending cell and `utils.ts sumMemberTotals`. That is *assigned minus completed*, which counts started work as pending. The in-product hint agrees with the code, not the story: `Assigned, not yet completed` |
| 8 | Counts are for the selected date | **Pass** | Grid, SLA card and member view all take `filter.fromDate/toDate`. Proven by the 25/11 switch: `ASSIGNED 0 / Across 0 members`. (The one In-progress figure that exists anywhere — the RCM drawer — is *not* date-scoped; see Defects) |
| 9 | Status mapping per team follows the OPTIMA statuses for that team's work | **Fail** | No per-team status mapping exists. The only status vocabulary in the stack is the generic `assignmentCompletionStatuses: [OPEN \| IN_PROGRESS \| DONE]` used by `GetMemberWorkProgressCounts`. Nothing reads a team's own statuses |
| **SLA and ageing** | | | |
| 10 | Figures for each **member, group and team** | **Partial** | Member and team only; **group is absent entirely**. Member: `OVERDUE` column, plus `AVG. TURNAROUND / SLA COMPLIANCE / SLA BREACHES` in the `Turnaround & SLA` card for the one selected row. Team: `SLA & ageing` card → `OVERDUE / DUE TO EXPIRE / TOTAL PENDING` |
| 11 | Overdue (not completed, past the team's deadline) | **Pass (built) / Blocked (behaviour)** | Rendered at both levels; every observed value was `0`, and `queueDashboardClaimsOverduePending` returns `{"overdueLast48h":0,"expiringNext24h":0,"totalPending":0,"byEncounterType":[]}`. No overdue work on dev to exercise it |
| 12 | Due to expire, **within the expiry window already configured in OPTIMA** | **Partial** | The figure exists (`DUE TO EXPIRE`) but the window is hardcoded to 24 hours, not read from configuration: it sums `claims.expiringNext24h + auths.expiringNext24h`, and the card subtitle states it — `Due to expire looks ahead 24 hours from now.` Also team-level only; never per member or group |
| 13 | Average turnaround time (allocation→completion, in hours) | **Pass (built) / Blocked (value)** | Present per member: `AVG. TURNAROUND`, formatted `{{hours}} h` via `avgTatHours = seconds / 3600`. Observed `Nothing completed yet` — the API returns `avgTatSeconds: null` for every work-item type because nothing has been completed on dev |
| 14 | SLA compliance % (completed within SLA ÷ completed) | **Pass (built) / Blocked (value)** | Present per member: `SLA COMPLIANCE`. Observed `Nothing decided yet`; `aggregateInsights` returns `compliancePct: null` when `slaCompliance + slaBreaches === 0`, which is the case for all six types |
| 15 | SLA breaches | **Pass (built) / Blocked (value)** | Present per member: `SLA BREACHES` → `0`. API `queueDashboardMemberView.insights[*].slaBreaches` is `0` on every type |
| **Workload and pending volumes** | | | |
| 16 | Each member's current load against their daily capacity | **Blocked** | Built and rendering, but not provable on dev. Column `WORKLOAD AGAINST CAPACITY` renders two meters per row. Observed for user `1034`: `2` `bill numbers` `NO LIMIT SET` and `0` `visits` `NO LIMIT SET`. Cause is data, named exactly: the live grid returns `"visitsAssigned":0,"dailyBillLimit":null,"dailyVisitLimit":null` for both members, and `capacityUsage` renders `No limit set` rather than `n / 0` |
| 17 | Medical Coding OP: **both** limits — visits and bill numbers (120/180 and 210/250) | **Blocked** | The path is complete end to end but cannot be exercised. The row type now carries `visitsAssigned`, `dailyBillLimit`, `dailyVisitLimit` (verified live, not from code), and `allocation-capacity-meter.tsx` renders `{{used}} / {{limit}}` per metric with its own bar. Two teams on dev *do* carry both limits — `optimaTeams` returns `ZZ-AUDIT-006-134822: dailyLimit 250, dailyVisitLimit 180` — but their members hold no allocation, and the Teams Dashboard has **no team filter** with which to scope to them (see #4). So no row on dev can show `210 / 250` |
| 18 | Pending claims per payer, with the members assigned to each | **Fail** | Absent. No payer panel, column or filter on the page; `queue-dashboard.graphql` has no payer-dimensioned query; `grep -i payer` over the whole `rcm-dashboard` slice hits only per-item metadata inside the RCM drawer (`insurancePayer` on a claim card). The prototype has no such view either |
| **Assign unallocated items from the claims worklist** | | | |
| 19 | Unallocated items are displayed **in the claims worklist** | **Fail** | They are not. `/claims` ("Claim Worklist", `features/claims`) renders `OPEN CLAIMS 0 / Total claims` and `No claims found`, with no unassigned section and no assignment filter — `grep -rni "assignment\|assignedTo\|unassigned" features/claims` returns three hits, all the read-only `assignment.assigneeUser.fullName` in `validation-drawer.tsx:136-138`. The unassigned list lives on `/rcm-dashboard` → `MY TEAM` → `Unassigned Items`, and on neither the Claim Worklist nor the new Teams Dashboard |
| 20 | An unallocated item can be assigned from the claims worklist | **Fail** | Same reason. `selfAssignWorkItems` and `assignWorkItems` are wired only into `unassigned-with-assign.tsx` on the RCM dashboard |
| 21 | Assigned items move to the selected member and become Allocated | **Blocked** | Could not be exercised: the `Unassigned Items` panel showed `CLAIMS 0 / AUTHORIZATIONS 0 / No unassigned items`, and `GetUnassignedValidationRequests` returns nothing for the window. No item to assign |

---

## What the refresh changed

Six verdicts moved once the checkout caught up with dev. All six were **worse** on the stale build.

| Criterion | At PR #457 | At `923d08f1` |
|---|---|---|
| 1 — view on Teams – Dashboard | **Fail** — `/master-data/teams/dashboard` rendered the literal `Not Found`; no such route in `routes.tsx` | **Pass** |
| 2, 3 — date of the allocation | **Partial** — only the RCM dashboard's `Date Range: Today` range filter existed; no "the allocation is for *date*" label anywhere | **Pass** — a single-date bar with a `Today` badge |
| 6 — member summary | **Fail** — columns were `Member / Claims / Authorizations / Resubmissions / Assigned / done / Overdue`; no Pending, no Completed label | **Partial** — Pending and Completed now present; In progress still absent |
| 12 — due to expire | **Partial**, team-level `Expiring in 24h` only | **Partial** — same window, now surfaced as `DUE TO EXPIRE` on the allocation view |
| 16, 17 — load against capacity | **Fail** — `isOverlimit` only, and a code comment reading *"isOverlimit is always false server-side until Phase 2 capacity"*; `maxVisits`/`maxBillNumbers` did not exist on `AssignmentSetting` | **Blocked** — both meters built, both limit fields live on the row |

Unchanged by the refresh: #4 (no team/group), #9, #18 (payer), #19–20 (claims worklist), and the
In-progress finding. The two **Blocked** verdicts caused by dev data and the `cs1_0.source` drift
stand as they were — those are environment, not build.

---

## Blocked verdicts, with the error or empty result actually seen

1. **`claimSubmissions` is entirely down on dev.** Every call fails:
   `{"errors":[{"message":"An unexpected error occurred","extensions":{"errorType":"UNKNOWN","code":"OPTIMA_UNKNOWN","serviceName":"optima:7050/graphql"}}],"data":{"claimSubmissions":null}}`.
   The `optima` pod log in `io-optima-dev` gives the cause verbatim:
   `java.sql.SQLSyntaxErrorException: Unknown column 'cs1_0.source' in 'field list'`
   on `select … cs1_0.`source` … from `claim_submission` cs1_0`.
   This breaks the claims half of the RCM drawer's work-progress bars (the only In-progress figure
   in the product) and `GetMemberAssignedClaimSubmissions`. It does **not** break the Teams
   Dashboard, whose four queries all returned cleanly.
2. **No unassigned work.** `Unassigned Items` → `CLAIMS 0 / AUTHORIZATIONS 0 / No unassigned items`.
   `authorizationSubmissions` → `totalCount: 0`. `rcmOptimaValidationRequests` → `totalCount: 8`,
   all already assigned.
3. **No member carries a capacity limit.** `queueDashboardTeamMemberGrid` for 30 Nov returns
   `[{"userId":"1034","userName":null,…,"visitsAssigned":0,"dailyBillLimit":null,"dailyVisitLimit":null,"isOverlimit":false},{"userId":"1",…same…}]`.
4. **Nothing completed, so no SLA arithmetic runs.** `queueDashboardMemberView` returns all six
   insight types as `{"completed":0,"overdue":0,"avgTatSeconds":null,"slaCompliance":0,"slaBreaches":0}`.
5. **`teamCoderAvailability` returns `[]`** for team `6`, which has three members.

---

## Departures from the prototype

For this story the shipped build is **ahead of** the prototype on most points — the Teams Dashboard
(#460) has no prototype counterpart. Where the story is silent the prototype is the baseline; where
they differ, the differences are:

| Point | Prototype (`:5190`) | Shipped (`923d08f1`) |
|---|---|---|
| The view itself | No "allocation for a day" view exists. The allocation dashboard is framed in **runs**, not dates: `Tonight's run`, `Last night's run`, a 14-run `Select` labelled `Nov 29 · manual`. No calendar, no today-default | A dedicated single-date view, `Teams – Dashboard`. **Shipped is ahead** |
| Member summary | `Person / Group / Allocated / Remaining` (`allocation-preview.tsx:209`). No Pending, no Completed, no In progress | `MEMBER / ASSIGNED / PENDING / COMPLETED / OVERDUE / WORKLOAD AGAINST CAPACITY`. **Shipped is ahead** |
| Capacity | No `used / limit` anywhere per member; group has a bare `Capacity` column unpaired with load. Heatmap carries the comment *"Phase 1 has no maxClaim/maxAuth"*. **No visit concept exists in the prototype at all** — `billNumber` is only an item identifier | Two meters per member, `{{used}} / {{limit}}` for bill numbers and visits. **Shipped is ahead, and is the only place the two-limit model is rendered** |
| Group as a dimension | **Prototype has it and shipped does not.** `By group (3)` tab with `Group / Matched / Allocated / Capacity`, and a run chart `Assigned by group (top 8 of 43)` | No group anywhere on the Teams Dashboard. **Regression against the prototype on criterion #4** |
| Unallocated, with a reason | **Prototype has it and shipped does not.** `Unallocated (89)` tab, columns `Item / Type / Criteria / Why not allocated`, e.g. `No group admits department "Physiotherapy" for authorization resubmission` — read-only, no assign | Shipped has assign (RCM dashboard) but no *why*. The two halves of this criterion sit in different products |
| Assign | Prototype's RCM panel assigns to self and to others, individually and in bulk (`Assign to me`, `Assign To`, `SelectionDock`) | Same panel, same mutations. **No difference** |
| Payer | No pending-per-payer view. Closest is `Why work fell through` → `Insurance payer 83 · INS001 (14), INS137 (12)…`, which is *unmatched* counts and names no members | Nothing. **Both fail #18** |
| In progress | Present in exactly one place — the member drawer's `In progress`, under a section explicitly badged `All data` / *"independent of the dashboard filters"* | Identical, and now additionally disclaimed in the Teams Dashboard footnote. **No difference** |

---

## What the BRD adds beyond the prototype

- A **single allocation date** with a today default and a previous-day selector, replacing the
  prototype's run picker. Built.
- **Pending** and **In progress** as distinct per-member counts. The prototype has neither per
  member; the build has Pending (mis-defined) and not In progress.
- **Both daily limits for Medical Coding OP** (visits *and* bill numbers). No visit concept exists
  in the prototype; the build added one.
- **Pending claims per payer, with the members assigned to each.** In neither.
- **Status mapping per team following OPTIMA's own statuses.** In neither.
- **Assignment from the claims worklist** specifically. In neither — both assign from a dashboard.

---

## Conflicts — flagged, not resolved

1. **"Pending (allocated, not started)" vs assigned-minus-completed.** The BRD defines Pending as
   *not started*; the build and the prototype both compute *not completed*, which silently folds
   in-progress work into Pending. Following the BRD, this is a Fail (#7). But it is also the
   arithmetic that makes Pending computable *at all* without the In-progress split (#6) — fixing #7
   and #6 is one piece of work, not two. **Decision needed from Ransiki:** is Pending allowed to
   mean "not completed" until the per-team status mapping (#9) exists?
2. **"Due to expire — within the expiry window already configured in OPTIMA" vs a hardcoded 24h.**
   The build looks ahead exactly 24 hours and says so on screen. The Engineering response of 20 Nov
   already asked *"We need the [x hours] threshold, and whether it is one value or per team"* — that
   question is still unanswered and the build shipped a default in the meantime. Following the BRD
   this is Partial, not Pass.
3. **"Unallocated items are displayed in the claims worklist" vs the dashboard panel.** The build
   puts assign on the RCM Supervisor Dashboard, not on `/claims`. It is possible the business team
   wrote "claims worklist" meaning that panel — the wording predates the panel's move. Verdict
   recorded as Fail against the literal BRD; **this needs one question before anyone builds an
   assign action into the Claim Worklist.**
4. **"by team and group" vs a dimension the dashboard does not have.** `docs/PHASE1-AXES.md` settles
   that group is the routing unit for AA-US-002/005, but no dashboard query returns a member's group
   and the Teams Dashboard has no team filter either. This is a BRD requirement with no schema behind
   it — closer to a dependency on AA-US-002 than a dashboard defect.
5. **The dashboard's two "pending" figures contradict each other on screen.** See Defects #2. The
   BRD asks for a member Pending (#6) and a team ageing view (#10) and does not say they are the
   same number; the build shows both at once, differing.

---

## Engineering-response comment — verified against the build

The 20 Nov "Engineering response" is ours and several of its claims no longer hold. Checked line by
line against `923d08f1`:

| Claim | Status |
|---|---|
| "a date filter defaulting to today and selectable to a previous day" | **True now** (it was not when written — that build had only a range filter) |
| "allocation shown by **team, group** and member" | **False.** Member only. No team filter, no group dimension on the Teams Dashboard |
| "per-member Assigned and Completed; Overdue; Average turnaround time; SLA compliance %; SLA breaches; a per-member drill-down; figures refreshing on open" | **True** |
| "unallocated items in the worklist, assignable to yourself or someone else" | **Half true.** Assignable — yes, both ways. "In the worklist" — no; the Claim Worklist has neither the list nor the action |
| Gap: "In progress — we show assigned and completed, not the started-but-not-finished split" | **Still true.** Confirmed against the current schema |
| Gap: "Due to expire — not built" | **Stale.** It is built, at team level, on a hardcoded 24h window |
| Gap: "Load against daily capacity — we flag a member as over limit but do not show the figure" | **Stale.** Both meters are built and both limit fields are live on the row |
| Gap: "Pending claims per payer — not built" | **Still true** |

The latest comment on the ticket (24 Nov, Ransiki) only says the description was updated from the
Navigator call; it adds nothing that overrides the acceptance criteria above. The 24/11 both-limits
decision is already carried in the description and is covered by #17.

---

## Defects outside the criteria

1. **Members are shown as numeric ids, not names.** Observed rows read `1034` and `1`. The API
   returns `"userName": null` for both; `allocation-member-table.tsx` falls back to
   `row.userName?.trim() || row.userId`. A supervisor reviewing an allocation sees a user id. The
   same user resolves to `rcm one` elsewhere (`userId 1109` over a wider date range), so the null is
   a backend gap on specific users, not a UI bug — but the fallback makes it invisible as a problem.
2. **Two contradictory "pending" figures on one screen.** On 30 Nov the summary strip read
   `PENDING 3 / Assigned, not yet completed` while the SLA card below it read `TOTAL PENDING 0`.
   The first is `Σ(assigned − completed)` over the grid; the second is
   `claims.totalPending + auths.totalPending`. Same day, same page, same word.
3. **No scoping to the teams a supervisor supervises.** The Needed Permissions section says
   *"View the Dashboard for the teams they supervise."* The page mounts
   `QueueDashboardFilterProvider` but renders no filter bar, so the only scope applied is
   `vendorId`, seeded from `me`. Every member in the vendor appears. This is also what makes #17
   unprovable.
4. **The one In-progress figure in the product can never be date-scoped.** The RCM drawer's work
   progress comes from `GetMemberWorkProgressCounts($assignedTo: [String]!)` — which takes **no date
   argument at all** — and is rendered under a section badged `ALL DATA` /
   *"independent of the dashboard filters"*. So even if #6 were satisfied by pointing at the drawer,
   criterion #8 ("counts are for the selected date") could not be.
5. **Two capacity queries are declared and used by nothing.** `teamCoderAvailability`
   (`dailyCapacity / currentWorkload / remainingCapacity / isAtCapacity`) and
   `effectiveAssignmentSettings` (`maxClaim / maxAuth` per user — returns `10 / 10` for users 1, 1034
   and 1109 on dev) both live in `rcm-dashboard.graphql` and are imported by no component:
   `grep -rn "teamCoderAvailability\|effectiveAssignmentSettings" src --include=*.tsx` outside
   `__generated__` returns nothing. Dead hooks, and a second capacity model competing with
   `dailyBillLimit / dailyVisitLimit`.
6. **`avgTatSeconds` is honest but `slaCompliance` is not.** `queueDashboardMemberView` returns
   `avgTatSeconds: null` when nothing completed (correct) but `slaCompliance: 0` in the same
   situation. `aggregateInsights` recovers from this by deriving `compliancePct` from
   `slaCompliance + slaBreaches`, so the UI shows `Nothing decided yet` rather than `0%` — but any
   other consumer reading the field directly will render a false `0%`.
7. **GraphQL introspection is disabled on the gateway** (`INTROSPECTION_DISABLED`), and field-level
   validation errors are masked to `"Incorrect Query"` with no field name. Schema questions have to
   be answered by probing one field at a time. Worth noting for anyone repeating this audit.

---

## Artefacts

Screenshots in
`C:\Users\CHAMGH~1\AppData\Local\Temp\claude\C--Users-ChamGhannoum-Desktop-auto-allocate-optima\2b539444-275e-4f89-8a6d-2d649f85a52b\scratchpad\shots\`:

- `60-alloc-dashboard.png` — Teams – Dashboard, full page, 30 Nov
- `61-alloc-member-selected.png` — member row selected, `Turnaround & SLA` populated
- `62-prev-day.png` — same view switched to 25 Nov, `No allocation for this date`
- `63-rcm-drawer.png` — RCM dashboard member drawer, `FULL ASSIGNED WORKLOAD` / `ALL DATA`
- `10-teams-dashboard.png` — the stale build's `Not Found`, kept for the record
- `50-_claims.png` — Claim Worklist, no unallocated section
- `proto-allocation-tab.png`, `proto-allocation-unallocated.png`, `proto-myteam-tab.png`,
  `proto-member-drawer.png` — prototype baseline
