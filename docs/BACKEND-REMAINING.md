# OPTIMA v2 — backend work remaining

Phase 1 of epic [OPTIMA-5496](https://app.clickup.com/t/1amdj41kvdg) (Teams Auto Allocation V2),
scoped to the dated grid: **Medical Coding OP** and **Claim Submission OP & IP**.

Repo: `my-workforce/optima-suite`, `services/core`. Target branch `io-optima-dev`.
Last updated 2026-11-26.

---

## Done — merged to `io-optima-dev`

| PR | Story | What |
|---|---|---|
| #381 | OPTIMA-5511 / AA-US-015 | `insurancePolicyGroupCode` on unassigned work items |
| #382 | OPTIMA-5503 / AA-US-007 | `readyForSubmissionAt` + allocation window fix; repository HQL parse guard |
| #383 | OPTIMA-5506 | `serviceDate` and `visitId` on claim validation work items |
| #384 | OPTIMA-5498 / AA-US-002 | Team `criteria` and `groups`, locked clauses, `CriterionOperator` |
| #386 | OPTIMA-5499 / AA-US-003 | Capacity: bill + visit limits, uniform/per-member, allow-exceed, equal share, derived totals |
| #387 | OPTIMA-5505 / AA-US-009 | Reassignment restricted to `MANAGE_ASSIGNMENTS` (supervisors) |
| #395 | OPTIMA-5498/5499 | **Fix:** `rcm_team_id` nullable on the new child tables — team creation with groups was broken |

A live production bug was fixed along the way in #382: claims readied *after* creation fell outside
the allocation window entirely.

## Open, not merged

| PR | What | Why it is parked |
|---|---|---|
| local `8a042477` | Require a daily limit when a team is **created** | **Held, by decision on 27/11: current behaviour stays as it is in prod.** It is a breaking API change and the risk of something outside the repo creating teams without capacity is not worth taking unvalidated. Written and tested, parked on `feature/OPTIMA-5499-require-limit-on-create`, ready if Ransiki confirms. See open question 5. |
| [#391](https://github.com/my-workforce/optima-suite/pull/391) | Carry `assignment_setting.max_claim` → `rcm_team.daily_limit` | Required by AA-US-006 ("Edit opens … with the current values"). Checks green. Unverified against data: **dev has zero teams**, so it is a no-op there. Verify on an environment that has teams before merging. |

---

## Remaining — blocking the engine

### 1. `effectiveCriteria` + `specificity` on groups
The allocation engine has to decide which group claims an item when several match. Today a group
exposes only its own clauses; it does not expose the team's locked clauses folded in, nor a
tie-break weight. Without both, the engine cannot be ported off the v1 tag strings.
*Story: AA-US-002 / AA-US-007. Not started.*

### 2. Dimension registry — `allocationDimensions` query
`Criterion.dimension` is a free-text registry code (`FACILITY`, `PAYER`, `WORK_ITEM_TYPE`,
`DEPARTMENT`, `CLAIM_STATUS`, `NET`, …). Nothing serves the list, its value sets, or which
operators each one accepts, so the UI cannot build a criteria picker and nothing validates a
typo'd dimension.
*Story: AA-US-002. Not started.*

### 3. Allocation date chosen by work item type
Raised on AA-US-007 and still open: the story's rule "use whichever allocation date is filled, flag
if more than one" will flag nearly every submission item, because a submission claim legitimately
carries both a service date and a ready-for-submission date. Recommendation on the ticket is to
pick the date from the team's work item type.
*Story: AA-US-007. Awaiting Ransiki.*

### 4. Equal share in the engine
The model carries `equalShare` (#386); the engine does not yet implement it. Claim Submission OP &
IP is **equal share, no fixed limit**, so both Phase 1 submission teams depend on it.
*Story: AA-US-003 / AA-US-011. Not started.*

### 5. Visit atomicity and the two limits together
Per the 24/11 Navigator call: all bills of one visit go to the same coder, and a coder stops at
250 bills **or** 180 visits, whichever is reached first. `visitId` landed in #383; the engine does
not yet group by it or count visits.
*Story: AA-US-010. Not started.*

### 6. Cross-group top-up
"Every coder is filled to their daily target on the same day. If their own payer group has fewer
claims, the balance is taken from other groups." Not modelled anywhere.
*Story: AA-US-010 (23/11 update). Not started.*

### 7. Unfinished work carried onto the next day
Submission: unfinished items are added **on top of** the next day's allocation (500 + 100 = 600).
For OP coding, whether the same applies is still open — Ransiki asked us.
*Story: AA-US-010. Open question.*

## Remaining — screens that cannot be built without it

### 8. `optimaTeamDelete` mutation — **missing entirely**
AA-US-006: "Yes removes the team and its groups." The full mutation set is `optimaTeamCreate`,
`optimaTeamUpdate`, `optimaTeamUserAdd`, `optimaTeamUserRemove`, `optimaTeamRotationComplete`,
and the two unavailability mutations. There is no delete. Found 26/11 while writing the smoke
test; it was missed in the original scoping.
*Story: AA-US-006. Not started.*

### 9. Teams list filters matching on team **or** group criteria
The list must filter by the routing axes, and a team matches when either it or any of its groups
carries the clause. The current filter input knows only the v1 fields.
*Story: AA-US-005. Not started.*

### 10. Unique team name
*Story: AA-US-001. Not started — decide case sensitivity and whether uniqueness is per vendor.*

### 11. Members filter on the teams list
*Story: AA-US-005. Not started.*

### 12. Allocation review dashboard
Workload per member, what each received and why.
*Story: AA-US-008. Not started, not scoped.*

---

## Verified against dev (26/11, 3.6.0-rc.42)

`tools/dev-smoke.py` drives the real gateway end to end. 14 of 18 checks pass, including every
critical one:

- team created with criteria, locked clauses, two groups and both limits; read back intact
- **a group restating a LOCKED team dimension is stripped** - the rule only `stripLockedDimensionsFromGroups` implements
- **the regression guard**: a save carrying only name+active succeeds, and the limit, criteria and
  groups all survive it
- equal share accepted with no limit

The four that did not pass, and what each turned out to be:

| check | verdict |
|---|---|
| `capacity` null for an empty team | **the test was wrong.** The server returns 0, which is correct - the sum over no members. The frontend util was returning null and has been changed to match (`2d9f244f`). |
| `visitCapacity` null for an empty team | same |
| a team with neither limit nor equal share is rejected | **the test was wrong** - the team still held its stored 250, so accepting was right. But probing further found a genuine gap on **create**, now fixed in `8a042477`. |
| delete | no `optimaTeamDelete` mutation exists (item 8 below) |

## Known problems in the repo, not ours

`io-optima-dev` has **6 test failures + 1 error** that pre-date this work and are unrelated to it —
verified by running them on a clean worktree of the branch:

- `FirstSubmittedItemOrderingTest` (5)
- `GuidelineServiceDiagnosticReportGateTest` (2)

Nobody can get a clean `mvn test` on dev until those are fixed. Worth raising with the team.

## Testing gap that caused #395

Service tests mock the repository, so no INSERT is ever issued and no database constraint is
exercised. The tests that would have caught the broken foreign key are `@Testcontainers` and skip
without Docker. Two DB-free guards now cover part of that surface:

- `RepositoryQueryParseTest` — every non-native `@Query` parses as HQL
- `RcmTeamChildForeignKeyNullableTest` — every unidirectional `@OneToMany` join column is nullable

Neither replaces a real database. **Docker on a dev machine, or a CI job that runs the
Testcontainers suite, is the actual fix** and is still missing.

---

## Open questions for Ransiki

1. OP coding: are unfinished claims added on top of the next day's limit, as for submission?
   *(She asked us — AA-US-010, 23/11.)*
2. Can team members still self-assign unallocated items, and should Team Leads have the same
   reassignment rights as supervisors? *(Epic, Reassignment section.)*
3. AA-US-007: confirm the allocation date is chosen by the team's work item type (item 3 above).
4. AA-US-014: does a remitted claim create a work item at all? In the traced production run,
   claim resubmission returned zero items.

5. **AA-US-003: should the API reject a team created with no daily limit?** The story says the
   limit is mandatory unless equal share is on, and the wizard enforces it. The API does not:
   verified on dev, `optimaTeamCreate` with no capacity fields is accepted and produces a team the
   engine cannot allocate to (it looks fine in the list and silently receives nothing).

   Enforcing it server-side is a **breaking API change** - it rejects any existing caller that
   creates a team without capacity. Inside `services/core` the only caller is the GraphQL resource
   the wizard drives, but scripts, n8n workflows or integrations outside the repo cannot be ruled
   out. Held on 27/11 for exactly that reason.

   What we need from Ransiki: is a team with no daily limit ever legitimate, or should the API
   refuse it? If it should refuse, we also need to decide what happens to any team already in that
   state.

Answered since, no longer open:
- *Who may reassign* — supervisors only, with a reason (Ransiki, 26/11). Shipped in #387.
- *Do existing teams keep their current capacity on edit* — yes, AA-US-006 requires it. PR #391.
- *"Own facility"* — `User.defaultBranch`, a real federated FK. No backend work needed.
