# Teams Auto-Allocation v2, Phase 1 — every PR merged to `io-optima-dev`

The 40 pull requests between `io-optima-test` and `io-optima-dev` as of 01/12/2026.
Thirty-nine are this epic; one (#457) is unrelated infrastructure.

Review them together at
`github.com/my-workforce/optima-suite/compare/io-optima-test...io-optima-dev`.

`BE` = `services/core`, `FE` = `ui/provider-app`.

| PR | Date | Story | Side | What it covers |
|---|---|---|---|---|
| #381 | 26/11 | AA-US-015 | BE | Carry the policy group code onto unassigned work items |
| #382 | 26/11 | AA-US-007 | BE | Allocate claim submissions by the date they became Ready for Submission |
| #383 | 26/11 | AA-US-010 | BE | Carry the service date — and the visit id — onto claim validation work items |
| #384 | 26/11 | AA-US-002 | BE | Give a team routing criteria and groups; `CriterionOperator` |
| #386 | 26/11 | AA-US-003 | BE | A daily visit limit alongside the bill limit |
| #387 | 26/11 | AA-US-009 | BE | Restrict reassignment to supervisors |
| #395 | 26/11 | AA-US-002 | BE | Fix: `rcm_team_id` nullable — team creation with groups was broken outright |
| #417 | 27/11 | AA-US-002 | BE | Serve the routing axes a team or group may filter on (the registry) |
| #418 | 27/11 | AA-US-006 | BE | Delete a team and the groups belonging to it |
| #419 | 27/11 | AA-US-002/003 | FE | Team criteria and capacity in the UI; match the server's capacity total |
| #420 | 27/11 | AA-US-003 | FE | Edit drawer rewired onto the team capacity model |
| #451 | 30/11 | AA-US-003 | BE | Let a team's visit limit be cleared |
| #391 | 30/11 | AA-US-003 | BE | Backfill: carry each team's v1 claims-a-day cap onto its new daily limit |
| #453 | 30/11 | AA-US-008 | BE | Measure a team's bill limit against bills, not every work item |
| #454 | 30/11 | AA-US-005 | BE | Teams-list filters; refuse a duplicate team name within a vendor |
| #455 | 30/11 | AA-US-015 | BE | Serve a payer's policy groups; report payers no member can receive |
| #456 | 30/11 | AA-US-002 | FE | Criteria builder; tag groups retired; high-cost switch; delete UI |
| #457 | 30/11 | — | FE | *(unrelated)* let the provider app run against `io-optima-dev` |
| #459 | 30/11 | AA-US-006 | FE | Make a team's routing editable; warn on duplicate group scopes |
| #460 | 30/11 | AA-US-008 | FE | The allocation review dashboard under Master Data > Teams |
| #461 | 30/11 | AA-US-005 | FE | Build the teams-list filter bar from the dimension registry |
| #466 | 30/11 | AA-US-001 | BE | Route on the OP/IP encounter category; stop requiring a branch |
| #467 | 30/11 | AA-US-001 | FE | Rebuild the wizard as Team Info / Groups / Rules / Review |
| #474 | 30/11 | AA-US-001 | BE | `AllocationDimensionLevel` — which height each axis may be filtered at |
| #475 | 30/11 | AA-US-001 | BE | `offered` — hide the routing axes Phase 1 does not define |
| #477 | 30/11 | AA-US-001 | FE | Read `level` and `offered` so Team Info offers exactly three axes |
| #479 | 30/11 | AA-US-002 | BE | Update a member's capacity in place instead of replacing the row |
| #481 | 30/11 | AA-US-002 | BE | Keep a group's identity; refuse an unreadable axis; admit the high-cost boundary |
| #486 | 30/11 | AA-US-002 | FE | Add a group filter by picking its axis, as a team filter is added |
| #487 | 30/11 | AA-US-002 | FE | Write the inclusive operator the high-cost switch promises |
| #489 | 30/11 | AA-US-003 | BE | Require a daily limit from any write that configures capacity |
| #490 | 30/11 | AA-US-003 | FE | Read a member's capacity override by the id the server stores it under |
| #492 | 30/11 | AA-US-004 | FE | Complete the Review summary; give Add Team a labelled Cancel |
| #493 | 30/11 | AA-US-005 | FE | Offer the Name filter the teams list is missing |
| #494 | 30/11 | AA-US-006 | BE | Widen the criterion operator column so a high-cost clause can be stored |
| #495 | 30/11 | AA-US-006 | FE | Send each stored group's id so an edit keeps the team's groups |
| #496 | 30/11 | AA-US-008 | BE | Pending and In progress per member; name the member; pending by payer |
| #497 | 30/11 | AA-US-008 | FE | Allocation by group; split Pending from In progress; name the members |
| #519 | 01/12 | AA-US-009 | BE | Refuse a reassignment to an id matching no active user; name both sides in the audit |
| #520 | 01/12 | AA-US-009 | FE | Keep the reason honest; surface the audit trail; open Change History |

## By story

| Story | PRs | Count |
|---|---|---|
| AA-US-001 Create a team – Team Info | 466, 467, 474, 475, 477 | 5 |
| AA-US-002 Configure groups | 384, 395, 417, 419, 456, 479, 481, 486, 487 | 9 |
| AA-US-003 Configure capacity rules | 386, 391, 419, 420, 451, 489, 490 | 7 |
| AA-US-004 Review, save and validate | 467, 489, 490, 492 | 4 |
| AA-US-005 View and filter teams | 417, 454, 455, 461, 475, 493 | 6 |
| AA-US-006 Edit, deactivate, delete | 418, 420, 459, 479, 481, 490, 494, 495 | 8 |
| AA-US-007 Run automatic allocation | 382 | 1 |
| AA-US-008 Review allocation and workload | 453, 460, 496, 497 | 4 |
| AA-US-009 Reassign work | 387, 519, 520 | 3 |
| AA-US-010 Medical Coding – OP | 383 | 1 |
| AA-US-012 / 013 Claim Submission OP & IP | 382 | 1 |
| AA-US-015 Allocate by policy group | 381, 455 | 2 |

Counts overlap: several PRs serve more than one story, which is why they add to
more than 40. #419, #420, #467, #479, #481, #489, #490 each appear twice.

## Three defects that were one defect in three acts

#481 added `GREATER_THAN_OR_EQUAL`, #487 made the UI write it, and neither
widened `rcm_team_criterion.operator` — a `varchar(20)` against a 21-character
value. Every high-cost clause failed to save with a bare `OPTIMA_UNKNOWN` until
**#494** widened the column and added `EnumColumnWidthTest`, which now guards
every `@Enumerated(STRING)` column in the schema.

## What these PRs do NOT cover

Audited 01/12. Four Phase 1 rules have no implementation:

| Rule | Stories | Where it belongs |
|---|---|---|
| All bills of one visit to the same coder | 007, 010 | engine |
| Own facility first, spare capacity to others | 007, 010, 012, 013 | engine — and blocked on an open product question: how a member's own facility is set |
| Twice-daily run schedule | 012, 013 | engine (the scheduler is a single `0 0 * * *`) |
| Unfinished work added on top of the next day | 007, 012, 013 | engine |

Plus one on OPTIMA's side: **AA-US-015 criterion 6** — the allocation view must
show pending claims per payer **and policy group**;
`QueueDashboardPayerPending` carries no policy-group dimension.
