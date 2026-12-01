# The routing axes Phase 1 actually defines

Read from all 13 Phase 1 stories in [OPTIMA-5496](https://app.clickup.com/t/1amdj41kvdg)
(AA-US-001 to 010, 012, 013, 015) on 2026-11-30. Phase 2 stories AA-US-011 and AA-US-014 are
out of scope here.

This exists because the build offers ten routing axes and the stories name seven.

## The axes, and where each is defined

| Axis | Team | Group | Teams list | Defined by |
|---|---|---|---|---|
| Facility | yes | only if the team set it to *Groups choose* | yes | AA-US-001, AA-US-005 |
| Work item type | yes | yes, **limited to the team's values** | yes | AA-US-001, AA-US-002, AA-US-005 |
| Encounter | yes | only if the team set it to *Groups choose* | **no** | AA-US-001 |
| Department | no | yes | yes | AA-US-002, AA-US-005 |
| Payer | no | yes | yes | AA-US-002, AA-US-005, AA-US-010 |
| Claim status | no | yes | yes | AA-US-002, AA-US-005 |
| Policy group | no | yes | yes | AA-US-015 only — *Phase 1 (Separated)*, and **out of scope for AA-US-002** |
| **Receiver** | — | — | — | **no story names it** |
| **Network** | — | — | — | **no story names it** |

**High cost is not an axis.** AA-US-002 makes it a toggle, off by default, with the amount
maintained separately (Resubmission: AED 3,000 net, OP and IP). The prototype agrees — it hides
numeric dimensions from the clause picker entirely (`hidden = allDims.filter(d => d.numeric)`).
So `NET` should not be offered as something an admin builds a clause on.

## What this means for the build

- **Receiver and Network are ours, not the BRD's.** They are in the shipped registry and in no
  story. They should not be offered in a Phase 1 team or group picker. Whether to delete them or
  merely hide them is a decision, not a cleanup — they may serve something outside this epic.
- **Policy group is Phase 1**, but on its own release line, and explicitly excluded from
  AA-US-002. A group picker built for AA-US-002 should not offer it yet.
- **Encounter is a team filter but not a Teams-list filter.** AA-US-005 lists Facility, Work item
  type, Department, Payer, Claim status and Members, and omits Encounter. Possibly deliberate,
  possibly an omission in the story. Worth one question to Ransiki.

## Two story requirements the build currently contradicts

- **AA-US-002:** *"A team with no groups cannot receive work. Next is disabled until at least one
  group exists."* The merged wizard warns but allows it. The prototype blocks it correctly.
- **AA-US-002:** group Work item type must be *"limited to the team's values"*. Not implemented.

## From the comments, not the descriptions

Read 2026-11-30 across the epic and stories 001, 002, 003, 005, 007, 010, 015. Ransiki's note on
the epic (24/11) says the grid there is the living source and each ticket is updated alongside it,
so **the latest dated comment wins over the description above it**.

No comment adds a routing axis. AA-US-005's thread confirms the same five list filters, and
AA-US-002's confirms the group set as Work item type, Department, Payer, Claim status plus any team
filter left on *Groups choose*. Receiver and Network are named nowhere, in any description or any
comment.

Decisions taken in comments that the descriptions do not yet carry:

| Story | Ransiki's decision | Date |
|---|---|---|
| AA-US-001 | RCM manager stays — already in OPTIMA's team set-up | 22/11 |
| AA-US-001 | Keep overlap detection **and** add the unique team name check; a duplicate name is refused | 22/11 |
| AA-US-007 | **Resubmission moved to Phase 2**; Medical Coding IP already Phase 2 | 23/11 |
| AA-US-007 | **Do not remove the claim-value term** — SGH wants higher-value OP coding claims prioritised | 23/11 |
| AA-US-007 | Date chosen by the team's work item type, not "whichever date is filled" | 23/11 |
| AA-US-007 | New rule: every coder filled to the same daily target the same day, balance taken from other groups; a group's excess goes to coders with spare capacity | 23/11 |
| AA-US-007 | Spare capacity across facilities: oldest work first, no fixed facility order | 23/11 |
| AA-US-003 / 010 | Both limits confirmed: 250 bill numbers **and** 180 visits, whichever is reached first | 24/11 |

Still open with the client at the time of reading: whether OP coding carries unfinished work on top
of the next day's limit, who covers facilities with no named submission officer, whether Team Leads
reassign, and how a member's own facility is set — there is no facility field on a member today,
so own-facility-first cannot be built until one exists.

> Caution on the "Engineering response" comments: they are ours, and several claim behaviour that
> is not in the build. AA-US-001's says "Next disabled until a name is entered" and "all three
> filter modes" were built and matching; neither was true on dev on 2026-11-30. Treat them as
> claims to verify, not as a record of what exists.
