# AA-US-005 — View and filter teams (OPTIMA-5501)

Audited 2026-11-30 against the shipped app on http://127.0.0.1:5182 (`optima-suite` @ `923d08f1`,
current `io-optima-dev`), the prototype on http://127.0.0.1:5190, and the live dev API at
`https://api.opt-dev.iohealth.com/gateway/graphql`.

> **Re-run notice.** A first pass was made against a stale checkout pinned at PR #457, which
> predated #460 (Teams Dashboard) and #461 (the Teams list filter bar). Every UI verdict below
> was re-taken after the checkout was pulled to `923d08f1` and the server restarted. The verdicts
> that changed are listed at the end. API findings and the prototype were never stale.

Screenshots referenced below are in the session scratchpad
`…\2b539444-275e-4f89-8a6d-2d649f85a52b\scratchpad\`.

---

## Verdicts

| # | Criterion (AA-US-005) | Verdict | Evidence observed |
|---|---|---|---|
| 1 | Row shows **Name** | **Pass** | `table thead th` = `["NAME","DESCRIPTION","CREATED","GROUPS","MEMBERS","STATUS","ACTIONS"]`; row 1 cell 1 = `"ZZ-AUDIT-006-140526-CAP"` (`shipped2-list.png`) |
| 2 | Row shows **Description** | **Pass** | Row 1 cell 2 = `"AA-US-006 capacity audit team. Safe to delete."`; a team with none renders `"—"` |
| 3 | Row shows **number of Groups with total daily capacity** | **Pass** | Row 1 cell 4 = `"1 group \| 300/day"`. Other rows observed: `"2 groups \| 750/day"`, `"1 group \| 0/day"`, `"0 groups \| No daily limit"` |
| 4 | Row shows **number of Members with initials** | **Pass** | Row 1 cell 5 = `"3 MEMBERS \| RO \| DA \| FA"`; a team with none renders `"0 MEMBERS"` with no avatars |
| 5 | Row shows **Status** | **Pass** | Row 1 cell 6 = `"Active"`, rendered as a toggle (`ROW1 ACTIONS[0] = "Active"`) |
| 6 | Row shows **Actions** | **Pass** | Column header `ACTIONS` present |
| 7 | Row actions **Edit, Members, Delete** | **Pass** | Row 1 button `aria-label`s = `["Active","Edit","Manage Members","Delete"]` |
| 8 | Filter: **free-text search on name or description** | **Pass** | Bar control `SEARCH` with placeholder `"Search name or description…"`; sent server-side as `filter.search`. API: `{"search":"probe"}` → `[{"id":"4","name":"ZZ-PROBE-nolimit"}]` (name hit); `{"search":"Safe to delete"}` → `[{"id":"3","name":"ZZ-SMOKE-155622","description":"OPTIMA v2 smoke test. Safe to delete."}]` (description-only hit) |
| 9 | Filter: **Name** | **Fail** | The filter bar has 13 controls and none of them is Name: `"STATUS / SEARCH / MEMBERS / TAG / FACILITY / WORK ITEM TYPE / DEPARTMENT / PAYER / RECEIVER / POLICY GROUP / NETWORK / CLAIM STATUS / ENCOUNTER"` + `"13 of 13"` (`shipped2-filterpanel.png`). `use-team-filter-fields.tsx` has no `TEAM_FILTER_NAME`; `constants.ts` defines no such constant. The backend supports it (`OptimaTeamFilterInput.name`, verified: `{"name":"ZZ-SMOKE"}` → `[{"id":"3"}]`) — only the UI control is missing |
| 10 | Filter: **Status (Active / Inactive, default Active)** | **Pass** | First `GetOptimaTeams` request on load carries `"active":true` with no user action; page shows applied chip `"APPLIED \| Status: \| Active"` and `"Filters 1"`. The inactive team `ZZ-SMOKE-155622` (API: `active:false`) is absent from the default list |
| 11 | Filter: **Facility, Work item type, Department, Payer, Claim status** | **Pass** | All five present in the bar. Applying *Work item type → Claim validation* sent `{"active":true,"criteria":[{"dimension":"WORK_ITEM_TYPE","values":["CLAIM_VALIDATION"]}],…}` and narrowed 4 rows → 1 (`shipped2-wit-filter.png`) |
| 12 | Filter: **Members** | **Pass** | `MEMBERS` control, placeholder `"Search team members…"`. Typing `Doaa` offered `"Doaa Alhaj (doaa.alhaj@mail.com)"`; picking it sent `{"active":true,"memberIds":["1100"],…}` and narrowed 4 rows → `["ZZ-AUDIT-006-140526-CAP"]` (`shipped2-members.png`). Correct: API `{"memberIds":["1100"]}` returns teams 6 and 8, and team 6 is inactive, so Status=Active correctly leaves only 8 |
| 13 | **Facility / Work item type / Department / Payer / Claim status match a team when its own team OR group filters include the selected value** | **Pass** | **Group side, via UI:** `ZZ-AUDIT-006-134822-E1` has no team-level CLAIM_STATUS clause; only its group `AUDIT-G2` carries `CLAIM_STATUS ANY`. Filtering *Claim status → Open* sent `criteria:[{"dimension":"CLAIM_STATUS","values":["OPEN"]}]` and returned exactly `["ZZ-AUDIT-006-134822-E1"]` (`shipped2-claimstatus.png`). **Group side, via API:** team 3 `ZZ-SMOKE-155622` carries `PAYER IN [DAMAN]` only on its group `High volume payer`; `{"criteria":[{"dimension":"PAYER","values":["DAMAN"]}]}` → `[{"id":"3","name":"ZZ-SMOKE-155622"}]`. **Team side:** the same team carries `FACILITY IN [20]` only at team level; `{"criteria":[{"dimension":"FACILITY","values":["20"]}]}` → `[{"id":"3"}]`. **Converse:** `{"criteria":[{"dimension":"PAYER","values":["AXA"]}]}` → `[]` |
| 14 | **Only teams matching all selected filters are shown** (AND) | **Pass** | API `{"criteria":[{"dimension":"PAYER","values":["DAMAN"]},{"dimension":"FACILITY","values":["20"]}]}` → `[{"id":"3"}]`; swapping facility to a value the team lacks, `[… {"dimension":"FACILITY","values":["99"]}]` → `[]`. Values inside one entry OR; entries AND |
| 15 | **Policy group filter out of scope** (AA-US-015) | **Fail** | The bar shows a `POLICY GROUP` control with the hint `"Pick one payer first — a policy group belongs to a payer."` The story's Out of Scope says the opposite |

---

## Departures from the prototype (:5190, the baseline)

The prototype teams list was read at *Master Data > Teams > TEAMS tab*.

| | Prototype (:5190) | Shipped (:5182) |
|---|---|---|
| Columns | `NAME, DESCRIPTION, GROUPS, MEMBERS, STATUS, ACTIONS` | adds **`CREATED`** between Description and Groups |
| Groups cell | `"3 \| 1,200 / day"` | `"1 group \| 300/day"`, `"0 groups \| No daily limit"` — same two numbers, different wording and an explicit no-limit state |
| Filter controls (count) | 9 | 13 |
| Filter list | `SEARCH, NAME, STATUS, FACILITY, WORK ITEM TYPE, ENCOUNTER, DEPARTMENT, INSURANCE PAYER, CLAIM STATUS` | `STATUS, SEARCH, MEMBERS, TAG, FACILITY, WORK ITEM TYPE, DEPARTMENT, PAYER, RECEIVER, POLICY GROUP, NETWORK, CLAIM STATUS, ENCOUNTER` |
| **Name filter** | present | **dropped** — a regression against both the prototype and the story |
| Members filter | absent | present (story requires it; shipped is ahead of the prototype) |
| Tag filter | absent | present (not in the story either way) |
| Receiver / Network / Policy group | absent | present (see defects below) |
| Status default | none — list opens on all teams | **Active** (story requires it; shipped is ahead of the prototype) |
| Where the filtering happens | client-side, over the fetched page, against the team's **active groups** only | server-side, one `optimaTeams` query per change |
| Search scope | client-side over name, nameAr, description **and member names/emails** | server-side over name **or** description only; members are a separate filter |

Prototype row actions are the same three (pencil / users / trash icons).

---

## What the BRD adds beyond the prototype

- **Status defaults to Active.** The prototype has no default. Shipped implements it
  (`defaultFilterValues: { status: "true" }` in `teams.tsx`), so the BRD wins and the build follows.
- **A Members filter in its own right.** The prototype only reached members through free-text
  search. Shipped implements it as `memberIds`, matched server-side against the team roster *or*
  any group's membership.
- **Search is "name or description"**, narrower than the prototype's haystack. Shipped follows
  the BRD: a member's name no longer satisfies the search box, which is a deliberate narrowing and
  not a defect, but it is a behaviour change for anyone used to the prototype.

---

## Conflicts — flagged, not resolved

### 1. "No clause for a dimension" — does it match, or not?

Still unresolved and still inconsistent, exactly as described before this audit. Both halves were
observed, not inferred:

- **Teams list (AA-US-005): no clause ⇒ does NOT match.** `ZZ-AUDIT-006-140526-CAP` has no
  CLAIM_STATUS clause on the team or on its one group. Filtering *Claim status → Open* dropped it
  and kept only the team whose group carries a CLAIM_STATUS clause. The backend is explicit:
  `RcmTeamRepository.clauseAdmits` builds an `EXISTS` over clause rows with that dimension, so a
  team with no such row cannot satisfy it.
- **Coverage report (AA-US-002/010): no clause ⇒ covers EVERYTHING.**
  `AllocationCoverageService.admits` is a second, independent implementation whose javadoc says
  *"no PAYER clause at all admits every payer that reaches the owner."*

So the two readings live in two separate code paths that can never agree. **Not resolved here.**
Noting only that the ClickUp "Engineering response" claim that the filter *"deliberately shares its
logic with the allocation matcher — so what the filter finds and what the engine actually routes
cannot drift apart"* is **false**: `RcmTeamRepository.criterionAdmits` (JPA Specification) and
`AllocationCoverageService.admits` (in-memory) are different code with opposite empty-clause
semantics.

### 2. Policy group is filterable although AA-US-005 excludes it

The story's Out of Scope is unambiguous (*"Policy group filter (AA-US-015, separate)"*), and the
control is in the bar. The registry serves `POLICY_GROUP` with `offered: true`, and the bar offers
every filterable dimension. Either the registry flag or the story is wrong; the story is the
authority, so this reads as a defect — but AA-US-015 is itself Phase 1, so it may be a deliberate
early landing. **Flagged, not resolved.**

### 3. Encounter is a teams-list filter although AA-US-005 does not name it

`docs/PHASE1-AXES.md` settles that AA-US-005 names Facility, Work item type, Department, Payer,
Claim status, Members, Name and Status, and **not** Encounter. The bar shows an `ENCOUNTER`
control with values `OP` / `IP`. Consistent with the prototype, which also shows it. Possibly an
omission in the story rather than a build error — the open question for Ransiki already recorded in
PHASE1-AXES stands.

---

## Defects outside the acceptance criteria

1. **Receiver and Network are offered in the list filter despite `offered: false`.**
   The registry, read live, returns:

   ```
   RECEIVER         level=GROUP  offered=False
   NETWORK          level=GROUP  offered=False
   NET              level=GROUP  offered=False   (correctly excluded — no IN operator)
   ```

   Yet the filter bar shows `RECEIVER` and `NETWORK` controls. `utils/team-filters.ts →
   isFilterableDimension()` tests only `operators.includes(IN)` and never reads `offered`, so the
   PR that "hides the routing axes Phase 1 does not define" (`22236335`) did not reach this screen.
   These are the two axes no Phase 1 story names at all. `NET` is correctly absent, by the operator
   test rather than by `offered`.

2. **"Total daily capacity" can read `0/day` for a team that has a daily limit.**
   `ZZ-HEALTHCHECK` has `dailyLimit: 250` but no members, and the cell shows `"1 group | 0/day"`.
   `teamGroupsSummary()` reads `team.capacity`, which is the roll-up of member limits, so a team
   with no members totals zero. Defensible, but `0/day` next to a configured limit of 250 reads as
   a bug to an admin. Worth a different empty state.

3. **The ClickUp "Engineering response" comment is now wrong in both directions.** It names the
   Members filter as the one gap ("Small addition") — Members is built and working. It does not
   mention the **Name** filter, which is the actual missing control. It also claims shared matcher
   logic that does not exist (see Conflict 1). The comment should be corrected rather than relied on.

4. **Introspection is disabled on the dev gateway** (`INTROSPECTION_DISABLED`), so filter-input
   shapes had to be read from `services/core/src/main/resources/schema/input.graphqls`. Not an
   AA-US-005 defect; noted because it shapes how any future audit can verify the API.

---

## Verdicts that changed after the checkout refresh

Against the stale #457 build, the filter bar held only `SEARCH / NAME / STATUS / TAG`, there was no
`GROUPS` column, and `__generated__/graphql.ts` carried an `OptimaTeamFilterInput` with no
`search`, `criteria` or `memberIds` fields — the outgoing request contained only `branchIds` and
`vendorId`. On the refreshed build:

| Criterion | Stale (#457) | Current (`923d08f1`) |
|---|---|---|
| 3 — Groups column with capacity | Fail (no column) | **Pass** |
| 9 — Name filter | Pass (control present) | **Fail** (control removed) |
| 10 — Status defaults to Active | Fail (no default; inactive team listed) | **Pass** |
| 11 — five routing filters | Fail (none present) | **Pass** |
| 12 — Members filter | Fail | **Pass** |
| 13 — team-OR-group matching reachable from the UI | Fail (UI could not send `criteria`) | **Pass** |
| 15 — Policy group excluded | Pass (not offered) | **Fail** (now offered) |

Criteria 1, 2, 4–8 and 14 were unaffected.

---

## Note on dev data

`io-optima-dev` is being changed by other work in parallel while this ran — teams appeared,
were renamed (`ZZ-AUDIT-006-134822` → `…-E1`), and were activated and deactivated between calls.
`ZZ-SMOKE-155622` read `active:false`, then `true`, then `false` again across the session. Row
counts in the evidence above are therefore point-in-time; the filter semantics they demonstrate
are not. Nothing in this audit wrote to dev.
