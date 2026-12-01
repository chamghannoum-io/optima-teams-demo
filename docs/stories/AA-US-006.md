# AA-US-006 — Edit, deactivate and delete a team

Audited 2026-11-30 against the shipped app on **http://127.0.0.1:5182** (io-optima-dev), source
`optima-suite` at `923d08f1` (current `io-optima-dev`), and the live API at
`https://api.opt-dev.iohealth.com/gateway/graphql`.
Prototype baseline: `auto-allocate-optima/standalone` on **http://127.0.0.1:5190**.

ClickUp: [AA-US-006 — Edit, deactivate and delete a team](https://app.clickup.com/t/1amdj41kvm1)
(OPTIMA-5502). Comments read 2026-11-30: Ransiki, 22/11 — *"keep automatic rotation to be done
separately, user will manually edit the groups for now"*; the description stands otherwise. The
"Engineering response" comment on the same ticket is ours and is **not** accurate — see the
Conflicts section.

> **Re-run note.** An earlier pass of this audit ran against a checkout pinned at PR #457, which
> predates #459 and #467 (the edit-drawer rewrite). Every UI verdict below was re-taken on the
> refreshed tree. The verdicts that changed are listed at the end.

---

## Verdict table

| # | Acceptance criterion | Verdict | Evidence observed |
|---|---|---|---|
| 1 | Edit opens the four Add Team steps with the current values | **Pass** | Edit drawer stepper DOM: `Team Info / Groups / Rules / Review`, `Step 1 of 4`. Values hydrated: `#edit-team-name = "ZZ-AUDIT-006-134822"`, `#edit-team-name-ar = "فريق التدقيق"`, `#edit-team-description = "AA-US-006 audit team. Safe to delete."`, `#edit-team-daily-limit = "250"`, `#edit-team-daily-visit-limit = "180"`, step-2 banner `This team takes / Facility: 20 / Work item type: Claim validation`, group cards `AUDIT-G1` + `AUDIT-G2` with their clauses. Screenshots `R-step1..4.png` |
| 2 | **All values can be edited** | **Fail** | Three breaks, all reproduced on the refreshed build — see 2a/2b/2c below |
| 2a | — per-member capacity | **Fail** | Team with `uniformCapacity:false` and three stored overrides (100/120/80). Step 3 renders the rows blank: `{"id":"edit-team-VXNlcjoxMTA5-daily-limit","ph":"250","val":""}` (and the same for `VXNlcjoxMTAw`, `VXNlcjoxMDk5`) — the input ids are base64 global ids, the stored `memberCapacities[].userId` are raw (`1109`). Drawer and Review both read `Team capacity 750 bills / day · 540 visits / day`, while the list cell and the API both say `300` (`optimaTeam(id:8).capacity = 300, visitCapacity = 150`). Pressing **Save** fails: console `[Apollo GraphQL Error] An unexpected error occurred`, drawer shows `An unexpected error occurred`, nothing is written |
| 2b | — group members | **Fail** | Every group-member checkbox renders unticked although the group has members: `edit-team-group-1-member-VXNlcjoxMTA5 → aria-checked "false"` etc., while the same card's label reads `MEMBERS (2)`. Ticking `rcm one` — already a member of that group — sent `memberIds: ["1109","1100","VXNlcjoxMTA5"]`; the server deduped it back to `["1109","1100"]`. Because every box starts unticked, there is no click that removes a stored member |
| 2c | — everything else | Pass | Name-only save sent `name/nameAr/description/active/branchIds/rotation*/teamSupervisorUserIds/rcmManagerUserId/capacity` and **no** `criteria`/`groups` key; API after: group ids still `4`,`5`, `memberIds` `["1109","1100"]` and `["1099"]` untouched. Switching the Facility clause from *Locked* to *Groups choose* sent `criteria:[{FACILITY,IN,["20"],locked:false},…]` and the API then returned `locked: false`. Renaming a group sent the full two-group list with correct `memberIds` and the API returned `AUDIT-G1-RENAMED` with its members intact |
| 3 | Changes take effect from the next allocation run | **Blocked** | No allocation run is observable from this audit. The update mutation writes the team row the engine reads; nothing more can be asserted without a run |
| 4 | Rotating payers is done by manually editing group members or filters | **Partial** | Filters: editable and round-trip (row 2c). Group members: not removable through the drawer (row 2b), so the manual half of the rotation workaround the 22/11 comment relies on is only half available |
| 5 | The Status toggle on the list activates or deactivates the team | **Pass** | Toggle on the row flipped the team to `Inactive`; API `optimaTeams` then returned `{"id":"6","active":false}`. Nothing else was lost — criteria, groups + memberIds, supervisor, manager, capacity all unchanged after the toggle. Filtering Status → Inactive and toggling back returned `active:true`. The toggle sends only `{name, active}`, which the server treats as a patch |
| 5b | An inactive team receives no new work; allocated work stays with its members | **Blocked** | Not observable without an allocation run |
| 6 | Delete asks for confirmation and states that assigned work stays assigned | **Pass** | Dialog DOM, verbatim: `Delete "ZZ-AUDIT-006-140526-CAP"?` / `The team and its groups, criteria and capacity rules are removed. Work currently assigned to members stays assigned to them, and members keep their accounts and any other team. This cannot be undone.` Buttons `["Yes","No"]` |
| 7 | Yes removes the team and its groups; members keep their accounts and stay on any other team | **Pass** | After Yes: `optimaTeam(id:"8")` → `null`; the row is gone from the list; `users(filter:{search:"doaa.alhaj@mail.com"})` → `{"id":"1100","isActive":true}`; the same three members are still on the other team (`usersDetails` of team 6 unchanged) |
| 8 | No closes the confirmation without changes | **Pass** | After No: dialog closed, `ROWS WITH TEAM AFTER: 1`, team still returned by the API |

---

## Defects found (detail)

### D1 — A team with per-member capacity cannot be saved at all (blocker)
Any save that carries a non-empty `memberCapacities` fails on update. Reproduced directly against
the API, independent of the UI:

```
optimaTeamUpdate(id:6, input:{name:…, memberCapacities:[{userId:"1099",dailyLimit:80,dailyVisitLimit:40}, …]})
→ {"errors":[{"message":"An unexpected error occurred",
   "extensions":{"errorType":"UNKNOWN","code":"OPTIMA_UNKNOWN","serviceName":"optima:7050/graphql"}}]}
```

`memberCapacities: []` succeeds — **and wipes the stored overrides** (observed: a team at
`capacity 300` became `capacity 750` with `memberCapacities: []`, `uniformCapacity` still false).
`optimaTeamCreate` with the same list succeeds, so this is specific to update. The failure is not
deterministic on count — 0→1 and 1→1 succeeded once each, 3→1, 1→3, 1→2 and 1→1 all failed — which
points at the `clear() + add()` of the mapped `memberCapacities` collection in
`RcmTeamServiceImpl.applyCapacity` rather than at validation; the error carries no field and no
message. Impact: the Edit drawer always sends `memberCapacities` when *Set capacity per member* is
on, so such a team is un-editable through the UI, including a plain rename.

### D2 — User ids are two shapes, and the drawer compares them directly
`usersDetails[].id` is a base64 global id (`VXNlcjoxMTA5`); `memberCapacities[].userId` and
`groups[].memberIds` are raw (`1109`). `capacityMembers` in `edit-team-drawer.tsx` is built from
`usersDetails`, and both `calculateTeamCapacity` (`utils.ts`, `new Map(capacity.memberCapacities.map(m => [m.userId, …]))`)
and `TeamGroupMembersField` (`selectedIds.includes(member.id)`) compare the two shapes. Results:
blank override rows, a wrong Team capacity on steps 3 and 4, and group member ticks that never
render. The server decodes global ids on the way in, so nothing is corrupted — but the screen does
not show what is stored, and group membership is effectively read-only.

### D3 — Editing any group regenerates every group id
`OptimaTeamGroupInput` carries no `id` (`services/core/src/main/resources/schema/input.graphqls`),
and `applyInput` does `team.getGroups().clear()` then `addAll(mapGroups(...))`. Observed across two
saves on one team: group ids went `4,5` → `11,12` → `14,15`. Member links are by **user** id and
survived every time, so the trap flagged in the brief does not bite membership — but a group's
identity is not stable across an edit, so anything that stores a group id (allocation history,
rotation order, audit) points at a row that no longer exists. **The prototype does not have this
problem**: its client sends `id: String(g.id).length > 8 ? null : g.id` and its resolver keeps
`g.id ?? String(gid++)`.

### D4 — Deactivating a team removes it from the default list view
The list opens with `defaultFilterValues: { status: "true" }` (`teams.tsx`, labelled AA-US-005).
After the Status toggle deactivates a team the row disappears on the next refetch. This is visible
rather than silent — the bar shows `APPLIED / Status: Active / Filters 1` — and the team comes back
under Status → Inactive, where the toggle reactivates it. Noted as a usability defect, not a
functional one.

---

## Departures from the prototype

| Area | Prototype (:5190) | Shipped | Note |
|---|---|---|---|
| Group identity on save | Group input carries `id`; the resolver reuses it | No `id` on the input; every group is recreated | D3 — regression against the baseline |
| Group member picker | Groups hold member **objects**, so ticks render and members can be removed | Ticks keyed on a different id shape; stored members cannot be removed | D2 |
| Delete dialog | Shows a deletion-impact preview: readiness after deletion, which teams still cover the work, and a warning when none do (`optimaTeamDeletionImpact`) | Plain confirmation, no impact query | Shipped is **less** than the baseline; the BRD does not ask for the preview, so this is a conscious loss, not a bug |
| Delete wording | *"Its groups and their tags go with it. Members keep their accounts and stay on any other team."* — says nothing about assigned work | Adds *"Work currently assigned to members stays assigned to them"* | Shipped follows the BRD; the prototype does not. **Shipped is right here** |
| Step 3 | "Rules" — the policy registry, per-family policies | Capacity rules only | Out of AA-US-006's scope; recorded for completeness |
| Edit entry point | One wizard serves create and edit | Separate `CreateTeamDrawer` / `EditTeamDrawer` sharing the step components | Equivalent for this story |

## What the BRD adds over the prototype

- The explicit sentence that **work already assigned stays assigned** on delete. Built, verbatim.
- **Yes / No** as the confirmation's button labels rather than *Delete team* / *Cancel*. Built.
- Delete removing "the team and its groups" — the server also removes criteria, member capacities,
  tags, the member list, branch list and unavailability windows, and deliberately leaves
  assignments and the hierarchy audit alone (`RcmTeamServiceImpl.delete`).

## Conflicts — flagged, not resolved

1. **The "Engineering response" comment on OPTIMA-5502 overstates the build.** It claims *"all
   values editable"* is built and matching. On dev today, a team with per-member capacity cannot be
   saved at all (D1) and a group's members cannot be removed (D2). The comment should be corrected
   before the client reads it as a statement of fact.
2. **Rotation.** The same comment flags that rotation scheduling is already built while the story
   puts it out of scope; Ransiki's 22/11 reply keeps it out and says the admin will edit groups
   manually. That workaround depends on group membership being editable, which it is not (D2) —
   worth putting back to Ransiki as a consequence of her decision, not as a new question.
3. **"Changes take effect from the next allocation run"** and **"an inactive team receives no new
   work"** are both unverifiable from the UI and the API alone. Neither is contradicted; both need
   an allocation run to be called a Pass.

## Defects outside the acceptance criteria

- **D4** above (list default hides a team the moment you deactivate it).
- The edit drawer sends `branchIds`, `teamSupervisorUserIds` and `rcmManagerUserId` as base64 global
  ids (`QnJhbmNoOjIw`, `VXNlcjoxMDg2`) while create sends raw ids. The server normalises both, so
  nothing breaks today, but the two callers disagree about the contract.
- The Review step (step 4) lists `Groups: 2` but shows neither the team filters nor any group's
  clauses or members — the one screen whose job is "what is about to be saved" omits the part of the
  save that is hardest to get right.
- One transient `An error occurred: Failed to fetch` on the teams list during the run; it did not
  reproduce.

## Verdicts that changed after the refreshed checkout

| Criterion | Stale tree (#457) | Current dev (`923d08f1`) |
|---|---|---|
| 1 — Edit opens the four Add Team steps with current values | Fail (steps were Team Info / Members / Settings / Review; no routing anywhere) | **Pass** |
| 2 — All values can be edited | Fail — team filters, groups, group criteria and group members were absent from the drawer and from every UI query | **Fail**, but for different and much narrower reasons (D1, D2) |
| 2c — criteria / groups round-trip | Fail (never sent) | **Pass** |
| D3 — group ids regenerate | Not reachable (groups not editable) | Confirmed, observed twice |

Everything else — the delete dialog wording, Yes/No behaviour, the status toggle, and the
`memberCapacities` update failure (which is server-side and was unaffected by the stale UI) — held
unchanged across both passes.

---

## Test data

| Team | Id | Created | Cleaned up |
|---|---|---|---|
| `ZZ-AUDIT-006-134822` → renamed `ZZ-AUDIT-006-134822-E1` | 6 | by me, via the API | **Yes** — deleted through the UI confirmation at the end of the run |
| `ZZ-AUDIT-006-140526-CAP` | 8 | by me, via the API | **Yes** — deleted through the UI confirmation (the "Yes" test) |

No other team was edited or deleted. `ZZ-HEALTHCHECK`, `ZZ-PROBE-nolimit` and `ZZ-SMOKE-155622`
were read only; `ZZ-SMOKE-155622` is still `active: false`, as it was found. Final state of
`optimaTeams`: ids 3, 4, 5 only.
