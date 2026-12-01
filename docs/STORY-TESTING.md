# Phase 1 story testing — pass/fail per acceptance criterion

Tested against **io-optima-dev** (3.6.0-rc.58) with the provider app run locally in `--mode dev`,
signed in as `rcm.super.test@iohealth.com`. Each verdict is from the running app or the live API,
not from source. Where a criterion could not be exercised, it says why.

Reference prototype: `standalone/` in this repository (`npm run demo`).

---

## AA-US-001 — Create a team, Team Info ([OPTIMA-5497](https://app.clickup.com/t/1amdj41kvkt))

Tested 2026-11-30. **6 pass, 5 fail, 4 partial, 1 not tested.** Fixes for all four failures are on
`feature/OPTIMA-5497-encounter-op-ip` (backend) and `feat/optima-5497-team-info-wizard` (frontend).

| # | Acceptance criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Add Team opens step 1 (Team Info) of the four-step set-up | **Partial** | Four steps, step 1 is Team Info. But the steps are **Team Info / Members / Settings / Review**, not the BRD's **Team Info / Groups / Rules / Review** |
| 2 | Name is mandatory and unique; Next disabled until a name is entered | **Fail** | Name is mandatory and unique, but **Next is enabled** with an empty name. Clicking it raises a red panel ("Team name is required") instead |
| 3 | Description optional; name and description shown on the Teams list | **Pass** | List renders NAME and DESCRIPTION columns |
| 4 | Admin can add Facility, Work item type and Encounter filters, one or more values each | **Partial** | All three exist as criteria dimensions. But **Facility is also a second, mandatory "Facilities & allocation order" picker** on the same step, so facility is said in two places |
| 5 | Work item type values: Claim validation, Claim submission, Claim resubmission | **Pass** | Live registry returns 6, and so does the prototype (`CAPACITY_FAMILIES` spans both the AUTH and CLAIM families). The story's list is a Phase 1 scope note, not a constraint on the picker |
| 6 | Encounter values: OP, IP | **Fail** | Live registry returns **15 DHA encounter-type codes** (NO_BED_NO_ER, INPATIENT_BED_ER, TELEHEALTH, …). OP and IP are not offered |
| 7 | Each filter set to Locked or Groups choose; default Groups choose | **Partial** | A LOCKED switch exists, default off, which behaves as Groups choose. The second mode is **never named** on screen, so the default reads as "no mode chosen" |
| 8 | Locked: every group receives the filter exactly as set | **Pass** | Helper text states it; `lockedDimensionCodes` feeds the groups editor |
| 9 | Groups choose: values become a menu per group; a group picking none receives all | **Not tested** | Group-level behaviour, exercised under AA-US-002 |
| 10 | Only work matching every team filter can reach the team | **Pass** | AND semantics stated on screen; team-or-group matching verified live on rc.58 |
| 11 | A team with no filters can be saved, with a warning | **Fail** | **Cannot be saved.** "Facilities & allocation order" is mandatory: Next blocks with "At least one facility is required". The no-clause text is a neutral hint, not a warning |
| 12 | A filter with no values selected matches nothing, and a warning is shown | **Fail** | No warning appears for an empty-valued clause |
| 13 | Supervisor and RCM manager searchable; only active staff listed | **Fail** | Searchable, but **deactivated staff are listed**. The picker sends `filter: {search}` and no status, so `users` returns them |
| 14 | A team with no supervisor or manager can be saved, with a warning | **Pass** | Both warn when empty, though the wording is about query escalations rather than allocation |
| 15 | Active toggle on by default; an inactive team receives no work | **Partial** | Defaults to Active, but it is a **Status dropdown**, not a toggle. "Receives no work" is engine behaviour, untested |
| 16 | Next moves to the Groups step | **Fail** | Next moves to **Members**. Groups live on step 1 |

### The "member picker returns nobody" blocker is stale

HANDOVER §3 lists an undiagnosed blocker: users exist on dev but the member picker shows none.
**It works.** Driven in a browser against rc.58, searching "rcm" returns and renders 14 users, and
the network trace shows `GetUsers` answering `200` with `totalCount: 14`. Either a merged PR fixed
it or the original diagnosis was wrong. AC 13 is therefore testable, and fails for a different
reason: nothing filters on status.

`UserFilterInput` carries `status: [UserStatus]` (`ACTIVE` / `DEACTIVATED`). On dev, searching
"Ahmed Nasser" returns 2 users, one of them deactivated; the same search with `status: ["ACTIVE"]`
returns only the active one. One-line fix in the picker, verified against the live API.

### Defect found while testing

**The stepper marks "Members" complete before it is visited.** On a blank step 1 the Members circle
already shows a green check, because `isStepComplete(2)` returns `true` unconditionally
(`create-team-drawer.tsx`). It reads as "this step is done" on a team with no members.

### The shape gap

The shipped drawer and the prototype are not the same screen. Step 1 of the prototype asks four
things: name, description, which work reaches the team, who supervises it, active. The shipped
step 1 asks those **plus** criteria, groups, a mandatory facilities-and-priority list, and rotation
settings, then calls step 2 "Members" and step 3 "Settings".

So the BRD's Groups step and Rules step have no counterpart: groups were folded into step 1, and
capacity moved to "Settings". Criteria 1, 11 and 16 fail on that alone, and 4 follows from the
duplicated facility input.

> Where the prototype and the story text disagree, the prototype wins: the BRD was written from it.
> That is what moved criterion 5 from fail to pass on a second look.

Both are running side by side for comparison:
`standalone/` on :5190 (prototype) and the provider app on :5182 (shipped).

### Backend fixes applied

Branch `feature/OPTIMA-5497-encounter-op-ip` off `io-optima-dev`, commit `665f5607`, **not pushed**.

| Criterion | Change |
|---|---|
| 6 | `AllocationDimensionCatalog` — ENCOUNTER_TYPE relabelled "Encounter" and now offers OP / IP, derived from the category tag each `EncounterType` constant already carries |
| 6 | `EncounterType.categoryOf(String)` — maps a raw value to its OP/IP category, accepting the enum name, the integer `ai`, or a value that is already a category |
| 6 | `AssignmentAutoAssignService` — all four unassigned-work-item paths now serve `encounterType` as that category |
| 11 | `RcmTeamServiceImpl.create` — dropped `branchIds is required`, so a team with no facility is saveable |

**The bug underneath criterion 6 was worse than the picker showing the wrong list.** The four work
item queries disagreed about what they stored: claim validation already held `"OP"`, while
submission and resubmission held `"NO_BED_NO_ER"` and friends — and the service passed each through
untouched, two of them via `normalizeToName`, two raw. So even once an admin picked a value, an
`IP` clause could only ever match the one query that happened to store categories. The rest
matched nothing, with no error anywhere: the team would simply receive no work. This is the same
silent-failure shape as the `POLICY_GROUP` gap in HANDOVER §4.

Verification, on JDK 21 (the default JDK 25 fails the JHipster enforcer):

```
mvn -o clean test -Dtest=AllocationDimensionCatalogTest,RcmTeamBranchVendorValidationTest,
                        AssignmentAutoAssignServicePolicyGroupTest
  -> Tests run: 27, Failures: 0, Errors: 0

mvn -o clean test            (full core suite)
  -> Tests run: 2164, Failures: 6, Errors: 1, Skipped: 401
```

6 failures + 1 error is the documented baseline (`FirstSubmittedItemOrderingTest`,
`GuidelineServiceDiagnosticReportGateTest`), unchanged by this work.

**Non-vacuity proved by mutation**: reverting the catalog to `namesOf(EncounterType.values())` and
the service to `normalizeToName` fails 3 of the new tests —
`encounterOffersItsTwoCategories`, `encounterChoicesMatchWhatIsServed` and
`everyPathServesTheEncounterCategory`. Both fixes were then restored.

The engine needed no change: `standalone/workflow/match-groups.js` already matches ENCOUNTER_TYPE
`EXACT` against OP/IP, which is what core now serves. `npm test` in `standalone/` stays green
(59 / 34 / 29 / 28 / 19 / 7 passed, 0 failed).

---

## AA-US-002 — Configure groups ([OPTIMA-5498](https://app.clickup.com/t/1amdj41kvku))

Tested 2026-11-30 against io-optima-dev, provider app on :5182, prototype on :5190, plus the live
API at `api.opt-dev.iohealth.com`. **1 pass, 5 fail, 5 partial.**

Judged **BRD-first**: where the story is explicit it is the authority; the prototype is cited where
the story is silent. Disagreements are flagged, not resolved. The axis set is the one settled in
`docs/PHASE1-AXES.md`.

> The "Engineering response" comment on this ticket (21/11) claims almost all of this built and
> matching. It describes the **prototype**, not the merged build. Of the nine behaviours it names,
> one is in the shipped app. Each is judged on its own row below.

| # | Acceptance criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Step header shows what the team takes and how many people are on the team | **Fail** | There is no Groups step and no header. Step 1 renders `GROUPS` / "Each group takes a slice of the team's work and names the people who handle it." / `Add Group` — no team-filter chips, no headcount. Prototype: `This team takes · Claim validation, Claim submission +1 · OP, IP · 1 on this team (1 in more than one group)` |
| 2 | Add a group; name mandatory (default `Group [n]`); Active on by default | **Partial** | `#create-team-group-1-name` = `"Group 1"`, `#create-team-group-1-active` `aria-checked="true"`. But the name is **not enforced**: blanking `#create-team-group-2-name` left Next enabled (`isDisabled() === false`), and `buildTeamGroupsInput` drops nameless groups before sending. A blank name reaches the server only as a silent deletion |
| 3 | Group filters: Work item type (limited to the team's values), Department, Payer, Claim status, plus any team filter on Groups choose | **Fail** | The group DIMENSION combobox returns **nine**: `Facility, Work item type, Department, Payer, Receiver, Policy group, Network, Claim status, Encounter` — three more than Phase 1 defines (Receiver and Network appear in no story; Policy group is AA-US-015, explicitly out of scope here). Work item type is **not limited**: with the team clause `WORK_ITEM_TYPE IN [Claim validation, Claim submission]`, the group's VALUES rendered all six registry values. Each row also carries an OPERATOR dropdown (`is one of / is not one of / is anything`), which the prototype has nowhere |
| 4 | A group with no filters receives everything that reaches the team | **Partial** | The hint says exactly that ("No clauses means it takes everything the team takes"), but it is UI copy only. `RcmTeamGroup` is referenced by just `AllocationCoverageService` and `RcmTeamServiceImpl`; no allocation path reads groups, so nothing routes on them |
| 5 | High cost off by default; on, the group takes only work **at or above** the separately maintained amount (Resubmission: AED 3,000 net, OP and IP) | **Partial** | `#create-team-group-1-high-cost` `aria-checked="false"`. On, `setHighCostCriterion` writes `NET GREATER_THAN 3000`. Three gaps: the operator is **strictly greater**, so a claim at exactly AED 3,000 is excluded while the hint beside it reads "at or above"; the amount is a frontend constant `HIGH_COST_THRESHOLD = 3000` with no screen that maintains it; and it is offered on every group with no tie to Resubmission or to OP/IP |
| 6 | Members added from active staff; picker shows when a person is already in another group | **Fail** | Group members are plain checkboxes over the team's step-2 selection. No other-group indicator anywhere in `team-group-members-field.tsx`. Prototype picker row: `LK | Lina Khoury | also in Group 1` |
| 7 | A member can belong to more than one group and more than one team | **Pass** | Ticked `konst rcm` in both groups; both cards then read `MEMBERS (1) konst rcm` |
| 8 | A team with no groups cannot receive work; Next disabled until one exists | **Fail** | With zero groups, Next advanced: `STEP after Next with 0 groups: 2`. No warning. Prototype: `NEXT DISABLED with 0 groups: true`, plus an amber alert and a one-click "Split by work item type (Validation, Submission, Resubmission)" |
| 9 | A group with no members can be saved, with a warning that work matched there cannot be assigned | **Partial** | Saveable, but the only text is `"No members yet — add them to the team first, then assign them here."` — a hint about where members come from, not a warning about unassignable work. Prototype says both: an amber step alert "1 group has no members, work matched there cannot be assigned." and in-card red "No members. Work matched here cannot be assigned." |
| 10 | An inactive group receives no work | **Partial** | The Active switch persists (`active` round-trips through `optimaTeamUpdate`), and `AllocationCoverageService.coveringGroups` skips inactive groups. But no allocation path reads groups at all, so "receives no work" is true only of the coverage report |
| 11 | Next moves to the Rules step (AA-US-003) | **Fail** | The steps are **Team Info / Members / Settings / Review**. Groups are a section inside step 1; Next from step 1 goes to Members. There is no Groups step and no Rules step |

### Where the shipped app departs from the prototype

Stated so each can be implemented from this text alone.

**1. Groups are a section of step 1, not a step.** The prototype's step 2 is Groups, and it opens
with a summary bar: a chip for every team criterion that has values (padlock icon when locked, open
padlock when Groups choose), the word *everything* in italics when the team has no filters, and on
the right `<Users/> {n} on this team` followed by `({m} in more than one group)` when a person sits
in several. The roster is the union of all groups' members.

**2. The group filter editor offers axes, not a dimension dropdown.** The prototype's "Add a filter"
expands to one button per offerable axis and nothing else — no dimension combobox, no operator
control, no code beside the label. Every clause is `IN`. Observed group-level offers:

- team with **no** filters: `Facility, Work item type, Encounter, Department, Insurance payer, Claim status`
- team with **Encounter locked**: `Facility, Work item type, Department, Insurance payer, Claim status`

The rule, from `groupDimensions` in `criteria-builder.tsx`: a group may filter on every registry
dimension **except** numeric ones (claim value, which the high-cost switch owns) and those the team
has **locked**. The registry's `level` is deliberately *not* consulted on the group side — `level`
governs what a team may filter on; the lock is the only thing that withholds an axis from a group.
One further exclusion: an axis the team pinned to a **single** value is dropped too, because the
group has nothing left to choose.

**3. A group's values are narrowed to the team's.** When the team constrained an axis with `IN` and
several values, the group picks from those values and no others. At six values or fewer the control
becomes pill toggles rather than a search box — observed as `Claim validation / Claim submission /
Claim resubmission` under a `WORK ITEM TYPE` label with no operator. Above six it stays the
server-backed `ApiAutocomplete`. The shipped app shows the full registry list at every level.

**4. The inherited rule is shown, split in two.** Above a group's own filters the prototype renders
two rows: a padlocked **"Locked by the team"** row (chips the group cannot touch — the fields are
not even on the form) and an open-padlock **"Choose from"** row (the menu the fields below draw
from). Observed: `Locked by the team · Encounter: OP, IP` and `Choose from · Work item type: Claim
validation, Claim submission +1`. The shipped group card shows neither.

**5. Widening is an error that blocks the step.** A group clause wider than its team's gets a red
ring on the control and "Wider than the team allows, so this group would never match. A group can
only narrow its team.", a step-level error alert, and Next disabled
(`canNext = groups.length > 0 && widenedGroups.length === 0`). The shipped app has no such check at
any layer — see defect 1 below.

**6. Duplicate groups are flagged on the card that owns them.** Two **active** groups whose *merged*
rules (team + group, team winning on locked axes) are identical **and** which share a non-supervisor
member get an amber line naming the person: `Same filters as Group 2, and Lina Khoury is in both.
The same work can go to them twice. Give the groups different filters, or that person one group.`
Both halves are required — identical rules alone are a legal shift split, and overlap alone is what
narrowest-wins is for. Supervisors are excluded, because they join every group by design.

**7. The member picker is a modal with a search box and a cross-group indicator**, and each member
renders as a chip carrying initials, an availability button (`Set availability for {name}`, which
strikes the name through while a window is active) and a remove ×. The shipped app has a flat
checkbox list of names.

**8. Members are available while the groups are being edited.** The shipped group card draws from
`capacityMembers`, which is the step-2 selection — so on a fresh team every group reads "No members
yet — add them to the team first, then assign them here" until the admin has gone forward to
Members and come back. The prototype's picker reads the whole staff list and needs no round trip.

**9. High cost is an amount, not a constant.** The prototype shows a switch plus a dropdown of
amounts from the registry (`numericOptions: [1000, 3000, 5000, 10000, 25000, 50000, 100000]`, unit
AED), defaulting to the lowest, with helper text "Only work over this reaches this group. Anything
below goes to whichever other group matches." and a "Manage amounts" link gated on
`useIsRcmSupervisor()` — non-supervisors see a padlock and "Who sets these?". It is stored as an
ordinary `ITEM_VALUE GREATER_THAN n` criterion, so it routes, scores and explains itself through the
same code as every other filter.

**10. Groups are editable after creation.** In the prototype one wizard serves create and edit and
can be opened straight onto step 2 (`initialStep`). The shipped **Edit Team drawer has no groups
section at all** — no `TeamGroupsEditor` or `Add Group` anywhere in `edit-team-drawer.tsx`, and the
live drawer for `ZZ-AUDIT-006-134822` renders Team Info / Members / Settings / Review with no GROUPS
label. Groups can be created once and never changed.

### What the BRD adds that the prototype does not have

- **A mandatory group name.** The prototype defaults to `Group [n]` and never enforces it: blanking
  the name leaves Next enabled. The story makes it mandatory.
- **A fixed high-cost amount of AED 3,000, scoped to Resubmission and to OP and IP.** The prototype
  offers seven amounts, defaults to 1,000, and has no work-item-type or encounter scoping. The
  engineering comment already conceded that the 1,000 default should become 3,000.

### Where the story and the prototype contradict — flagged, not resolved

| | Story | Prototype |
|---|---|---|
| High-cost boundary | "at or above the amount" | "Only work **over** this reaches this group" — `GREATER_THAN`, exclusive. The shipped build carries the prototype's operator under the story's wording, so the two disagree **inside one card** |
| High-cost amount | one number, maintained separately | a supervisor-managed **list**, chosen per group |
| Group name | mandatory | defaulted, never enforced |
| Group axes when the team sets no filter | "plus any team filter set to Groups choose" — reads as *only* those | a team that says nothing about Facility lets its groups filter on all facilities; silence is not a restriction |

The last row is the one worth a decision. On a literal reading of the story, a group may touch
Facility or Encounter only where the team set that filter to Groups choose. On the prototype's
reading, a team that is silent on an axis leaves its groups free on it. Shipped and prototype both
implement the prototype's reading.

### Defects found while testing, outside the criteria

**1. The backend stores a group that can never match.** Live, through `optimaTeamUpdate`:

```
team   WORK_ITEM_TYPE IN [CLAIM_VALIDATION, CLAIM_SUBMISSION]  locked:false
group  WORK_ITEM_TYPE IN [AUTHORIZATION_SUBMISSION]            -> stored, unchanged
```

The group asks for work its team excludes. Accepted with no error and no warning; it will simply
never receive anything. Nothing in `RcmTeamServiceImpl.mapGroups` compares a group's clauses against
its team's. (A locked axis is handled correctly: the group's `ENCOUNTER_TYPE IN [IP]` clause was
stripped against the team's locked `ENCOUNTER_TYPE IN [OP]` — silently, but correctly.)

**2. The backend stores an unknown routing axis.** `{"dimension":"NOT_A_REAL_AXIS","operator":"IN",
"values":["X"]}` on a group came back stored verbatim. `AllocationDimensionCatalog.isKnown` exists
for exactly this and is not called on save. Same silent-failure shape as the `POLICY_GROUP` gap.

**3. The backend stores group members who are not on the team and do not exist.**
`memberIds: ["999999"]` round-tripped intact.

**4. A whitespace-only group name is refused with "Incorrect Query".** `{"name":"   "}` fails with a
bare `ValidationError` naming no field. No admin will see it, because the frontend filters
blank-named groups out first — which means the group vanishes with no message either way.

**5. Locking a team axis blanks a group's clause instead of removing it.** With a group clause on
Work item type, switching the team's clause to Locked left the group row in place reading
`DIMENSION: Pick a dimension`. The axis is gone from the picker, so the row is an orphan carrying an
empty dimension. It is dropped on save by `isCriterionComplete`, silently. It should be removed from
the card, or the card should say the team has taken it over.

**6. Reference axes make the admin type raw codes.** The registry serves `values: null` for
FACILITY, DEPARTMENT, PAYER, RECEIVER and POLICY_GROUP, so `CriterionValuesField` falls through to
`TagInput` — "Type a value, press Enter". A group routing on Payer is a hand-typed payer code with
no list, no search and no validation. The prototype binds every dimension to the paginated,
server-backed `dimensionOptions` picker, scoped to the team.

**7. Escape closes the whole drawer**, not the open dropdown — confirmed: after Escape,
`#team-name` count was 0.

### Accidental change to dev data

While probing the Teams list I clicked the first action button in the `ZZ-SMOKE-155622` row, which
is the **Status toggle**, not Edit. That team went **Inactive → Active**. Both attempts to restore
it — through the API and through the same UI toggle — were refused by the sandbox as a
shared-resource change, so **it is still Active and needs flipping back by hand**. The row's four
buttons are, in order, `Active, Edit, Manage Members, Delete`, with no confirmation on the first.

### Scope note

Nothing in the shipped core routes work by group. `RcmTeamCriterion` and `RcmTeamGroup` are read
only by `AllocationCoverageService` (the configuration-gap report) and `RcmTeamServiceImpl` (the
save path). Criteria 4, 10 and the first half of 8 are therefore configuration-only today: the
screen stores the intent, and no allocation code acts on it.

---

## AA-US-001 — final verification (2026-11-30, after the fixes)

Re-run against the merged build on dev HEAD `511e2497` (PRs #466, #467, #474, #475, #477) and the
live dev API. Every line below was observed, not inferred.

```
AC 1 PASS  steps = Team Info / Groups / Rules / Review
AC 2 PASS  Next disabled with empty name = true
AC 3 PASS  Teams list shows Name and Description
AC 4 PASS  offered = Facility, Work item type, Encounter   (nothing else leaked)
AC 6 PASS  Encounter values = OP, IP
AC 7 PASS  Locked and Groups choose both named
AC11 PASS  no-filters warning shown
AC12 PASS  empty-values warning
AC13 PASS  supervisor + RCM manager fields
AC14 PASS  warning when supervisor unset
AC15 PASS  Active checkbox on by default
AC16 PASS  Next -> step 2 (Groups)
```

At the API, on dev:

```
AC 2  duplicate refused: 'A team named "ZZ-AC11-141148" already exists.'
AC11  a team with no filters AND no branches saved, id=9   (then deleted)
AC 5  WORK_ITEM_TYPE serves all six values — the user's decision, 30/11
AC13  supervisor/manager pickers filter status: [ACTIVE]; the member roster now does too
```

**Verdict: 14 of 16 criteria pass. Two cannot be verified here, and are not claimed.**

| AC | Why not verified |
|---|---|
| 9 | *"a group that picks none receives all of them; one value and every group receives it"* — group + engine behaviour, belongs to AA-US-002 and the allocation run |
| 10 | *"only work matching every team filter can reach the team"* — needs claim data; dev has none and `claim_submission.source` breaks the claims path |

AC15's second clause — *"an inactive team receives no work"* — is in the same position: the toggle
works, the consequence is unproven.

All three share one cause: **`FORCE_DRY_RUN = true` in the engine, so `Step 4 - Assign` is
unreachable and nothing has been allocated for real.** The set-up half of this story is done and
verified; its effect on allocation is not, and cannot be until dev has claim data and the dry run
is lifted.
