# AA-US-003 — Configure capacity rules ([OPTIMA-5499](https://app.clickup.com/t/1amdj41kvkw))

Audited 2026-11-30 against the running build, **after** the `optima-suite` checkout was refreshed
to `923d08f1` (current `io-optima-dev`) and :5182 restarted. Everything below was re-observed on
that build; the earlier pass against the stale tree (pinned at PR #457) is superseded.

- Shipped app: provider app on `http://127.0.0.1:5182`, signed in as `rcm.super.test@iohealth.com`,
  against io-optima-dev.
- Live API: `https://api.opt-dev.iohealth.com/gateway/graphql`.
- Prototype baseline: `standalone/` on `http://127.0.0.1:5190`, Edit Team → step 3 **Rules**.
- Story source: ClickUp description **plus** the three comments on the ticket; the latest
  (24/11, Ransiki) is the Navigator-call update that introduced the visit limit, and it wins over
  the description above it.

Step 3 of the shipped wizard is now **Rules** (`Team Info / Groups / Rules / Review`), matching the
BRD. Its heading reads "Capacity Rules" and it renders `TeamRulesStep` → `TeamCapacitySettings`.

---

## Verdicts

| # | Acceptance criterion | Verdict | Evidence observed |
|---|---|---|---|
| 1 | Daily limit per person, whole number > 0, mandatory unless Equal share | **Partial** | Mandatory is enforced: on arriving at step 3 the footer **Next is `disabled: true`** and the panel shows "A bill limit is required unless the team shares work equally."; after typing 250 it is `disabled: false`. **"Whole number > 0" is not enforced**: typing `0` leaves Next enabled and the total reads "100 bills / day"; typing `2.5` reads back `"2.5"` and the total reads **"102.5 bills / day"**. `min=1 step=1` are browser hints only — `validateTeamCapacity` tests `== null` and nothing else |
| 2 | The limit counts work items (bill numbers); OP coding = 250 bills per coder | **Pass** | Field label `BILLS / DAY PER MEMBER *`, id `create-team-daily-limit`; 250 accepted; Review shows "Bills / day per member 250"; API: team 6 `dailyLimit: 250` |
| 3 | Optional daily visit limit per person, whole number > 0, applies only when entered | **Partial** | Field `create-team-daily-visit-limit`, label `VISITS / DAY PER MEMBER` (no `*`), hint "Optional. Applied alongside the bill limit — a member stops at whichever is reached first."; 180 accepted and persisted (`dailyVisitLimit: 180`); clearing it in the edit drawer drops the second total to "750 bills / day" alone. Same whole-number/`> 0` gap as #1 — no client validation |
| 4 | Both limits set → the member stops at whichever is reached first | **Blocked** | Not exercisable from this screen, and **no allocation-side consumer exists in the shipped build**: the only readers of `dailyLimit`/`dailyVisitLimit`/`equalShare`/`allowExceedCapacity` in `services/core` are `graphql/type/TypeRcmTeam.java` (derived totals) and `service/QueueDashboardService.java` (AA-US-008 display + `isOverlimit`). `AssignmentAutoAssignService` forwards the request to the Cortex agent and mentions no capacity field. The v2 engine in this repo (`standalone/workflow/distribute.js`) has a single per-family `limit` and **no visit concept at all** |
| 5 | Set capacity per member ticked → the member's own limits replace the team limits, for bills **and** visits; blanks use the team limits | **Partial** | **Create drawer: works.** Switch `create-team-per-member` reveals one row per member with `…-daily-limit` / `…-daily-visit-limit`, placeholders `250` / `180` meaning "inherit"; typing 100 for one member moved the total from "500 bills / day · 360 visits / day" to "350 bills / day · 360 visits / day". **Edit drawer: broken** — see defect D1: stored overrides never appear and the total is wrong |
| 6 | Set capacity per member cleared → all members use the team limits, individual values ignored | **Pass** | Edit drawer on team 6 (3 members, 250/180): hydrated "750 bills / day · 540 visits / day"; per-member on + one override of 100 → "600 bills / day · 540 visits / day"; per-member off again → back to **"750 bills / day · 540 visits / day"**, member rows hidden. Not sent either: `toCapacityInput` omits `memberCapacities` while `uniformCapacity` is true |
| 7 | Keep allocating past the limit is a per-team switch | **Partial** | Switch `create-team-allow-exceed` exists, per team, default off, hint "On: work above the limit still goes to the least-loaded member. Off: it waits for the next run."; persisted — API team 6 `allowExceedCapacity: true`. The behaviour itself has no consumer in the shipped build (see #4) |
| 8 | Equal share on → neither limit is used; the day's work is split equally, difference ≤ 1 item | **Partial** | Config is built and correct: switch `create-team-equal-share` → both limit inputs `disabled: true`, `create-team-allow-exceed` and `create-team-per-member` `disabled: true`, the `*` leaves the bills label, Next stays enabled with no limit, and the total reads **"No limit — work is shared equally."** The ≤ 1 spread is engine behaviour with no shipped consumer (#4); the repo's v2 engine does implement it (`sharesEqually` + least-used ordering in `distribute.js`) |
| 9 | Team capacity is the sum of the members' limits, read-only; both totals when a visit limit is set | **Partial** | Read-only block, no input: "Team capacity / 500 bills / day · 360 visits / day" (2 members × 250/180); Review: "Team capacity 350 bills / day · 360 visits / day"; with no visit limit only one total shows ("750 bills / day"). The API serves the same derived pair — team 6 `capacity: 750, visitCapacity: 540`, team 8 `capacity: 300, visitCapacity: 150` — with no settable counterpart. **Partial because the edit drawer's number is wrong whenever per-member overrides are stored** (defect D1) |
| 10 | Next moves to the Review step (AA-US-004) | **Pass** | Next from step 3 lands on "Step 4 of 4" with "Assignment Settings — Bills / day per member 250 · Visits / day per member 180 · Team capacity 350 bills / day · 360 visits / day" and a "Create Team" button |

Screenshots (session scratchpad): `shots/73-step3-default.png`, `shots/74-equal-share.png`,
`shots/75-review.png`, `shots/90-edit-rules.png`, `shots/81-proto-rules.png`.

---

## Defects

### D1 — The Edit drawer loses every per-member override, and shows a wrong team capacity

The worst thing found. Team 8 (`ZZ-AUDIT-006-140526-CAP`) on dev stores:

```
uniformCapacity: false
memberCapacities: [ {userId "1099", 80/40}, {userId "1100", 120/60}, {userId "1109", 100/50} ]
capacity: 300   visitCapacity: 150
```

The teams list renders "300/day" from that. Open the same team's Edit drawer → Rules and you get:

- every member override field **empty**, showing the team placeholder — ids
  `edit-team-VXNlcjoxMTA5-daily-limit`, `edit-team-VXNlcjoxMTAw-…`, `edit-team-VXNlcjoxMDk5-…`;
- "Team capacity **750 bills / day · 540 visits / day**" — the uniform figure, contradicting both
  the API (`capacity: 300`) and the list column on the screen behind it.

Cause: the overrides are keyed by the raw user id the API stores (`"1099"`), but the panel looks
them up by `selectedMembers[].id`, which `edit-team-drawer.tsx` seeds from
`team.usersDetails[].id` — the federated global id, `base64("User:1109") = "VXNlcjoxMTA5"`. The
lookup in `TeamCapacitySettings` (`capacity.memberCapacities.find(e => e.userId === member.id)`)
and in `calculateTeamCapacity` therefore never matches.

The create drawer is not affected: its members come from the user search, whose ids are numeric
(`create-team-1109-daily-limit` was observed), so a team created in the UI stores ids the server
can read back.

Consequence worth checking before the fix ships (code-traced, not observed — a save was not
performed): typing into a member row in the Edit drawer calls `patchMember` with the **global** id,
which would add a second `memberCapacities` entry under a userId the server's `getCapacity()` never
matches against `getUsers()`. The admin's edit would then appear to save and change nothing.

Fix shape: map one way at the boundary — either resolve `usersDetails[].id` to the numeric id when
seeding `selectedMembers`, or normalise both sides in the lookup.

### D2 — 0 and decimals pass the client

Covered under criterion 1. `validateTeamCapacity` only rejects a missing limit. The server does
reject `<= 0` (`RcmTeamServiceImpl.applyCapacity`, "Daily limit must be greater than 0."), so the
user meets this as a failed save rather than a blocked field; a fractional value is not range-checked
anywhere on the client and reaches the `Int` scalar.

### D3 — The server's "required unless equal share" rule can be skipped

`applyCapacity` only runs the check when `dailyLimit` **or** `equalShare` is present in the input
(`boolean choosesMode = …`). A write that sets, say, only `uniformCapacity` escapes it. Dev carries
exactly such a team: `ZZ-PROBE-nolimit` — `dailyLimit: null, equalShare: false, capacity: null`,
rendered as "No daily limit" in the teams list. The UI cannot produce it (the create mutation always
sends `equalShare`), so this is an API-surface gap. The write probe that would reproduce it was not
run — creating records on dev was blocked in this session.

### D4 — Review does not show the per-member overrides it totals

Review lists "Bills / day per member 250 / Visits / day per member 180 / Team capacity 350 bills /
day", with the 350 coming from a 100 override that appears nowhere on the step. The reader cannot
reconcile the total with the numbers shown.

### D5 — Two of our own "Engineering response" claims on this ticket are now wrong

Per the brief's warning, these were treated as claims and checked:

- *"Equal share is not built."* It is built, in the UI, exactly as the AC describes (criterion 8).
  What is not built is any consumer of it in the shipped backend.
- *"Visit ID does not appear anywhere in the work item data we receive."* It does now.
  `ClaimSubmission`, `AuthorizationSubmission` and the validation request all expose `visitId`
  (`schema/types.graphqls`), and `QueueDashboardService.resolveVisitId` (OPTIMA-5506) counts
  distinct visits per member from them for AA-US-008. The ticket's Dependencies note
  ("Visit ID must be available on work items… This needs a backend change") should be closed.

---

## Departures from the prototype

The prototype's step 3 is a **policy registry**, not a fixed set of capacity columns. Observed on
:5190 (Edit Team → Rules, "Claims Team OP (Ajman)"):

| # | Prototype (:5190) | Shipped (:5182) | To implement |
|---|---|---|---|
| 1 | Limits are **policy rows scoped to a capacity family** — `pol-DAILY_LIMIT-CLAIM` value 150, unit `ITEMS/DAY` — offered only when the team's own work makes them relevant ("a claims team is asked about value and an authorisation team is not"). `CAPACITY_FAMILIES`: AUTH and CLAIM, each with its own `defaultLimit` (150) | Two fixed team-wide number fields, bills and visits | Deliberate divergence; see the conflict list below |
| 2 | "Keep allocating past the limit" is **per family**, defaulting from the family (`allowExceedByDefault`: AUTH `true`, CLAIM `false`) | One per-team switch, default off | Same conflict |
| 3 | "Set capacity per member" is a **Checkbox** (`role="checkbox"`), and the member table is **always visible**, its inputs merely `disabled` while uniform | A **Switch**, and the member rows are **removed from the DOM** while uniform or under equal share | Prototype keeps the roster legible while the limit is uniform; shipped hides who would be affected |
| 4 | Member list is a **table** with a header row `MEMBER / CAP / DAY` | A borderless flex list, name + inputs, labels `sr-only` | Restore the column headers, now that there are two columns to tell apart |
| 5 | Roster = the **de-duplicated union of the groups' members**, with the note "10 group memberships de-duplicate to 8 people, so nobody is counted twice" | Roster = step 2's "Selected Members" list; a member on the team but in no group still adds to the total, and the de-dup note is absent | Decide which population "team capacity" means; if it stays the roster, say so on screen |
| 6 | Derived-capacity box reads "**Team capacity is derived, never set directly:** 1,200 items/day **across 8 members**" | "Team capacity / 500 bills / day · 360 visits / day" | The "derived, never set directly" sentence and the member count are both load-bearing and both gone |
| 7 | No mandatory limit — step 3 never blocks, and the limit arrives pre-filled at 150 | Mandatory (Next disabled), no default | Shipped follows the BRD here; noting it so the change is not mistaken for a regression |
| 8 | No visit limit and no equal share at all | Both present | BRD additions, below |

## What the BRD adds that the prototype lacks

1. The **visit limit** as a second, optional per-person limit (24/11 Navigator call).
2. The **dual-limit stop rule** — whichever of 250 bills / 180 visits is reached first.
3. **Equal share** as a mode that disables both limits.
4. A **per-member visit override** alongside the bill override.
5. **Team capacity showing both totals** when a visit limit is set.
6. The bill limit being **mandatory** unless equal share is on.

Items 1–5 are built in the configuration screen. Items 1–3 have no enforcement anywhere yet
(criterion 4).

## BRD vs prototype — flagged, not resolved

1. **Scope of the limit.** The BRD says one daily limit per person, per team. The prototype says one
   per **capacity family**, because an authorisation and a claim are not the same unit of work. A
   team that handles both can express only one number in the shipped build. Needs a decision from
   Ransiki — it is the difference between "250 bills" and "250 bills, 150 authorisations".
2. **Keep allocating past the limit.** Per-team in the BRD, per-family (with opposite defaults per
   family) in the prototype. The prototype's defaults encode a real rule: authorisations never wait,
   claims do. Flattening it to one team switch loses that.
3. **Units.** The AC says "The daily limit counts work items (visits/ bill numbers)" in one bullet
   and then makes visits a separate limit in the next. The build settles it as bills
   ("BILLS / DAY PER MEMBER"), which is almost certainly right, but the first bullet should be
   reworded so the next reader does not re-open it.
4. **A default limit.** The prototype pre-fills 150 and never blocks; the BRD makes the field
   mandatory with no default. Worth confirming nobody wanted a default.
