# AA-US-004 — Review, save and validate a team

Audit of [OPTIMA-5500](https://app.clickup.com/t/1amdj41kvky) against the running build, 2026-11-30.

| | |
|---|---|
| Shipped app | http://127.0.0.1:5182 against `io-optima-dev` |
| Verified against | `optima-suite` @ `511e2497` (PR #477, *team-info-filters*) |
| Prototype baseline | http://127.0.0.1:5190, `standalone/src/features/master-data/team-wizard.tsx` |
| Authority order | BRD/story first; prototype where the story is silent; conflicts flagged, not resolved |

> **Re-run notice.** A first pass was made against a checkout pinned at PR #457 and is discarded.
> Everything below was observed after the refresh. The checkout moved again mid-audit
> (#475 → #477), which changed the Team Info step's filter UI; the verdicts below are against
> `511e2497`. Where a verdict would have differed on the stale tree it is called out.

## Comments read

- **Ransiki, 22/11 (latest dated comment):** *"Let's keep the RCM Manager as it's currently
  implemented."* This outranks the description and settles the RCM manager row. The build
  complies.
- **"Engineering response" (ours, 22/11) — two claims are false on the current build:**
  - *"each group listed alongside its filters and member count"* — **not built.** Review shows a
    group *count* only. See AC-2.
  - *"the RCM manager row depends on AA-US-001 [because] we hold supervisors only today"* —
    stale. The RCM Manager row is present and saves `rcmManagerUserId`. See AC-1.

## Verdict table

| # | Acceptance criterion | Verdict | Evidence observed |
|---|---|---|---|
| 1 | Summary shows team name, description, team filters, number of groups, members (people **and memberships**), rules, total capacity, supervisor, RCM manager and status | **Partial** | Review DOM text (`shots/final-review.png`): `Name ZZ-AUDIT-004-102536` · `Description AA-US-004 audit. Safe to delete.` · `Status ACTIVE` · `Groups 1` · `This team takes / Facility: 4, 5 / Work item type: Claim validation` · `Team Supervisor rcm one (rcm1@mail.com)` · `RCM Manager Doaa Alhaj (doaa.alhaj@mail.com)` · `Members (2)` + two names/emails · `Bills / day per member 25` · `Visits / day per member 18` · `Team capacity 50 bills / day · 36 visits / day`. **8 of 10 present.** Missing: the **memberships** figure (people only), and **rules** is incomplete (see AC-7 note). Facility values print as raw ids `4, 5`, not names. |
| 2 | Each group is listed with its filters and member count | **Fail** | Full Review text contains no group list — only the row `Groups` / `1`. Saved team has group `Validation A` with 2 members and the Review never names it. (`shots/final-review.png`, `shots/edit-review.png` — same gap in the Edit drawer.) |
| 3 | Back returns to the previous step with values kept | **Pass** | Review → Back → Rules: `#create-team-daily-limit` = `25`, `#create-team-daily-visit-limit` = `18`. → Back → Groups: `Selected Members (2)`, group `Validation A`, `MEMBERS (2)`. → Back → Team Info: `#create-team-name` = `ZZ-PROBE3`, `#create-team-description` = `AA-US-004 audit. Safe to delete.`, both filters, supervisor and RCM manager still set. (`shots/back-s3.png`, `back-s2.png`, `back-s1.png`) |
| 4 | Cancel at any step closes Add Team without saving | **Pass (with departure)** | Filled through step 2 as `ZZ-AUDIT-004-CANCEL-246763`, clicked `button[aria-label="Close dialog"]` → dialog count `0`; after reload the list still reads `2 TEAMS` and does not contain the name; reopening Add Team gives `name value=""`, `Step 1 of 4`, `No clauses yet`. **Departure:** there is no control labelled *Cancel* in Add Team — only the X. (Edit Team does have a footer `Close`.) |
| 5 | Create team saves the team and shows it on the Teams list | **Pass** | `CreateOptimaTeam` → `{"data":{"optimaTeamCreate":{"id":"10","name":"ZZ-AUDIT-004-102536",…}}}`; drawer closed; list row `ZZ-AUDIT-004-102536 · AA-US-004 audit. Safe to delete. · 11/30/2026 · 1 group 50/day · 2 MEMBERS · Active`. API read-back of `optimaTeam(id:"10")` returns both criteria, the group with `memberIds ["1100","1099"]`, `dailyLimit 25`, `dailyVisitLimit 18`, `teamSupervisorUserIds ["1109"]`, `rcmManagerUserId "1100"`. |
| 6 | A saved team takes effect from the next allocation run; work already allocated is not changed | **Partial** | Observable half only. Every GraphQL operation fired by Save was captured: `mutation UpdateOptimaTeam` then `query GetOptimaTeams` — nothing allocates or re-allocates on save, and the read-back after Save is byte-identical to the read-back after Create (no groups, criteria or capacity lost). The *next-run* half is engine behaviour and not observable from this story's UI. **Departure:** the prototype says so on screen (*"Saving changes what tonight's run will do…"*); the shipped Review says nothing about when the save takes effect. |
| 7 | In Review, team capacity shows both totals for Medical Coding OP team (visit, bills) | **Pass (caveat)** | Review row `Team capacity` → `50 bills / day · 36 visits / day` for 2 members × 25 bills / 18 visits. **Caveat:** no *Medical Coding OP* team exists on `io-optima-dev` (list holds only `ZZ-*` teams), so the named team could not be used; verified with an equivalent two-limit team. Note the per-member visit row renders only when `!equalShare && dailyVisitLimit != null`. |

## Departures from the prototype

The story is silent on all of these, so the prototype is the baseline.

1. **No per-group block.** Prototype Review has a `GROUPS` card listing every group with its
   filters and a `N members` badge. Shipped Review has a single `Groups: 1` row. This is also
   AC-2.
2. **No memberships figure.** Prototype: `Members  0 (0 memberships)`. Shipped: `Members (2)`
   with a name/email list. People only.
3. **Rules summary is narrower.** Prototype shows a `Policies` row naming each applicable policy
   and its value. Shipped shows `Assignment Settings` with bills/day, visits/day and the team
   total — and **omits the other two rules even when they are on**: with *Keep allocating past
   the limit* and *Set capacity per member* both toggled on, the Review text is unchanged
   (`shots/rules-on.png` vs `shots/rules-review.png`).
4. **No labelled Cancel in Add Team.** Prototype has a `Cancel` button in the footer at every
   step. Add Team has only `button[aria-label="Close dialog"]`; Edit Team has a footer `Close`.
   The behaviour is right, the affordance is not the prototype's.
5. **No "when this takes effect" note.** Prototype closes Review with the tonight's-run
   footnote; shipped Review has no equivalent.
6. **Supervisor rendering differs (shipped is better).** Prototype shows `Supervisors  none` /
   a count; shipped names the person and, when empty, shows an `emptyHint` explaining that
   escalations will not reach them.
7. **Shipped adds, prototype has not:** a per-section `Edit` link that jumps to that step
   (×3), a `Rotation` row, a `Name (AR)` row, and the `RCM Manager` row.
8. **Team-filter rendering differs.** Prototype prints value badges with a `Not ` prefix for
   `NOT_IN` and `any` for `ANY`. Shipped prints `TeamFiltersSummary` badges carrying a
   padlock/unlock icon for the locked state — more information, different shape.

## What the BRD adds beyond the prototype

- **RCM manager** — absent from the prototype entirely (`grep -rn "rcmManager" standalone/src`
  returns nothing). Required by the AC, confirmed by Ransiki's 22/11 comment, present in the
  build.
- **Both capacity totals (visit, bills)** — the prototype has one derived number
  (`0 items/day across 0 members`). The AC requires two; the build gives two.
- **"Create team / Save"** naming — the build matches (`Create Team` in Add, `Save` in Edit).

## Conflicts (flagged, not resolved)

1. **AC-1 says the summary shows "members (people and memberships)".** The prototype agrees
   (it prints both). The build prints people only. This is not a BRD-vs-prototype conflict —
   both sources agree and the build is short. Logged as AC-1 Partial.
2. **AC-7 names the *Medical Coding OP* team.** No such team exists on `io-optima-dev`. Either
   the AC is written against a dataset we do not have, or that team is still to be seeded.
   Worth one question to Ransiki before this AC can be signed off literally.
3. **The "Engineering response" comment claims AC-2 is built.** It is not. The comment should
   be corrected on the ticket, not relied on.

## Defects found outside the acceptance criteria

1. **Facility, Department and Payer criterion values display as raw ids.** Review prints
   `Facility: 4, 5`; so do the Team Info chips after any re-render (Back to step 1, or reopening
   the team in Edit) — only chips in the picker's own session show `SGH- Ajman` / `SGH- Sharjah`.
   Cause confirmed against the live registry: `allocationDimensions` returns `values: []` for
   `FACILITY`, `DEPARTMENT`, `PAYER`, `RECEIVER`, `POLICY_GROUP`, `NETWORK` and `NET`, and
   `dimensionValueLabel` falls back to the raw value. Only `WORK_ITEM_TYPE` (6),
   `CLAIM_STATUS` (8) and `ENCOUNTER_TYPE` (2) carry labels. This makes the AC-1 "team filters"
   row unreadable for the commonest axis.
2. **Add Team / Edit Team footer asymmetry.** Edit has a `Close` button; Add has none. A user
   mid-wizard in Add Team has only the X.
3. **No confirm-on-discard.** Closing Add Team after three steps of input discards everything
   with no prompt. The prototype behaves the same way, so this is a shared gap, not a
   regression — but it is worth raising given AC-4 exists to protect the Admin from mistakes.
4. **Review's empty-value handling is inconsistent.** `ReviewRow` renders `—` plus a hint for an
   empty supervisor/RCM manager, but `description` and `nameAr` rows are omitted entirely when
   blank, so the reviewer cannot tell "no description" from "row not rendered".

## What this audit created

| Artifact | Where | State |
|---|---|---|
| Team `ZZ-AUDIT-004-102536` (id `10`) | `io-optima-dev` | **Left in place.** Disposable — delete when convenient. Created via the wizard, then re-saved once through Edit → Review → Save to capture the save path. |
| Draft `ZZ-AUDIT-004-CANCEL-246763` | — | Discarded by design (the AC-4 test). Never saved. |
| Drafts `ZZ-PROBE2`, `ZZ-PROBE3`, `ZZ-PROBE-RULES` | — | Exploratory, never saved. |

No source file was modified. Screenshots are under the session scratchpad
(`…/scratchpad/.aa004/shots/`): `final-review.png`, `edit-review.png`, `back-s1..s3.png`,
`cancel-after-list.png`, `cancel-reopen.png`, `rules-on.png`, `rules-review.png`,
`after-create.png`, `after-save.png`.
