# AA-US-009 — Reassign work

Audited 2026-11-30 against [OPTIMA-5505](https://app.clickup.com/t/1amdj41kvme) (Phase 1, epic
*Review and Manage Allocation*). Description re-read together with both comments; the latest comment
(Ransiki, "Ticket updated based on the latest comments received on 23/11") says the description *is*
the current text, so the description is the authority here and no comment overrides it.

Evidence sources: the live dev API (`https://api.opt-dev.iohealth.com/gateway/graphql`) called with
an **RCM_SUPERVISOR** token (`rcm.super.test@iohealth.com`, user id 1034) and a plain **RCM** token
(`rcm1@mail.com`, user id 1109); the shipped backend at
`optima-suite/services/core/src/main/java/com/i3hub/optima/`; the shipped frontend at
`optima-suite/ui/provider-app/`; the prototype at `auto-allocate-optima/standalone`.

---

## Verdict table

| # | Acceptance criterion | Verdict | Evidence observed |
|---|---|---|---|
| 1 | Only RCM Supervisors can reassign. The option isn't available to normal RCM users. | **Pass** | Supervisor token → `{"data":{"reassignWorkItems":{"success":true,"message":"Successfully reassigned 1 work items"}}}`. Coder token, identical call → `{"errors":[{"message":"You do not have permission to perform this action","extensions":{"errorType":"PERMISSION_DENIED","code":"OPTIMA_PERMISSION_DENIED"}}],"data":{"reassignWorkItems":null}}`. Rule is `@HasPermission(Permission.MANAGE_ASSIGNMENTS)` at `web/graphql/AssignmentGraphQLResource.java:384`, with `ASSIGNMENT_CODER` deliberately excluded. Claiming unallocated work stays open to the coder: `selfAssignWorkItems` with the coder token → `"Successfully self-assigned 2 work items"`. `assignWorkItems` (assigning to *another* person) with the coder token → `OPTIMA_PERMISSION_DENIED`. |
| 2 | Supervisor selects one or more items **from a member's queue**, then selects the new member. | **Partial** | The reassign entry point exists only in the claims table (`assignee-picker.tsx`, `selection-dock.tsx`). It does **not** exist on a member's queue. The prototype's member queue, `standalone/src/features/rcm-dashboard/components/member-detail-drawer.tsx` (1168 lines), contains no `reassign`, `assign` action, or selection control — `grep -i "reassign"` returns nothing; it only reads `useGetMemberAssignedClaimsQuery` etc. for display. The sole prototype consumer of the picker, `rcm-dashboard/components/unassigned-with-assign.tsx:518`, passes `currentAssigneeId={null}` — that is the **unallocated** list (AA-US-008), where `isAssigned` is false and the reason dialog never opens. |
| 3 | Only **active** members **eligible for the item** can be selected. | **Partial** | *Active:* honoured in the UI — `use-active-claims.tsx:201-209` queries `useGetRcmUsersQuery({ filter: { status: "ACTIVE", vendorUserType: [VendorUserTypes.Rcm] } })`. *Eligible for the item:* no filter at all — nothing narrows the list by team, group, facility, work item type or any routing axis. And the API validates nothing: reassigning to `newAssigneeId: "1"` (not a user id in this data — real ids seen are 1034, 1109, 9054, 3914) returned `success:true` and wrote `assigneeId: "1"` onto assignment 386. The eligibility rule is therefore cosmetic even for the part that is implemented. |
| 4 | Items can be reassigned one at a time or in bulk. | **Pass** | Single: `workItemIds:["X-PROBE"]` → `"Successfully reassigned 1 work items"`, `totalCount:1`. Bulk: `workItemIds:["X-PROBE-B","X-PROBE-C"]` → `"Successfully reassigned 2 work items"`, `totalCount:2`, both assignments returned with `assignedByName:"rcm.supervisor io test"`. `selection-dock.tsx` carries the same multi-select reason dialog as the single picker. |
| 5 | Reason mandatory; options **TAT, Coder capacity reached, Coder unavailable / on leave, Other**; notes optional, **mandatory when Other**. | **Partial** | *Mandatory:* yes at the schema — `reassignmentReason: ReassignmentReason!` (`schema/input.graphqls:988`); omitting it or sending `null` → `{"errors":[{"message":"Incorrect Query","extensions":{"code":"BAD_USER_INPUT"}}]}`. *Option set:* **seven**, not four — `REQUIRES_REVIEW, REQUIRES_REWORK, INCORRECT_ASSIGNMENT, URGENT_TURNAROUND, CODER_CAPACITY_IS_REACHED, CODER_ON_LEAVE_UNAVAILABLE, OTHER` (`enum.graphqls:507`, `domain/ReassignmentReason.java`, and the same seven `<option>` values in both the shipped and prototype pickers). There is **no "TAT"**; the nearest is "Urgent turnaround". *Notes mandatory when Other:* enforced **only in the dialog** (`canConfirmReassign = … && (!isOtherReason || reassignmentNotes.trim().length > 0)`, shipped `assignee-picker.tsx:212-215`). The API does not enforce it: `{"reassignmentReason":"OTHER"}` with no `notes` and no `otherReasonText` returned `success:true` and wrote the audit row with `reassignmentReason:"Other", notes:null`. |
| 6 | The reassignment can't be saved without a reason. | **Partial** | True through the schema (above), but the shipped client fabricates one when a caller omits it: `use-active-claims.tsx:972` — `reassignmentReason: options?.reassignmentReason ?? ReassignmentReason.RequiresReview`. Any path that bypasses the dialog (the picker and dock both accept `collectReassignReason={false}`, used by Request Auth) silently writes **"Needs review by specialist or different coder"** as the stored reason. |
| 7 | System records **who, when, from whom, to whom, and the reason**. **The record is visible on the item.** | **Partial** — and the story's own Dependencies note is **out of date** | *Recorded:* **yes, verified live.** `assignmentActivities(filter:{workItemId:"X-PROBE"})` returned activity **id 339**: `actionType:"REASSIGN", performedById:"1034", performedByName:"rcm.supervisor io test", oldAssigneeId:"1109", oldAssigneeName:"rcm one", newAssigneeId:"1", reassignmentReason:"Other", actionTimestamp:"2026-11-30T09:47:33+00:00"`. `assignmentActivities(filter:{actionType:REASSIGN})` shows `totalCount: 32` historic rows. Written by `AssignmentServiceImpl.logAssignmentActivity` (line 792) into the `assignment_activity` table; exposed as `AssignmentActivity` / `assignmentActivities` (`queries.graphqls:396`). **The Dependencies note "The audit record (who, when, from, to) isn't built yet. Only the reason and notes are stored today" is false as of today.** *Visible on the item:* **no.** `grep -rn "assignmentActivities\|AssignmentActivity"` across `apps/` and `packages/` (excluding `__generated__`) returns **nothing** — no screen queries it. The claim drawer's "Change History" modal (`claim-audit-history-modal.tsx`) is fed from `ClaimSubmission.auditTrail` (OPTIMA-3581), a different audit source that carries claim field changes, not assignment moves. The `Assignment` GraphQL type exposes no activity/history field (`__type(name:"Assignment")` has no `activit*`/`histor*`/`audit*` field), so the trail is reachable only through a separate top-level query nobody calls. |
| 8 | Cover for leave/absence is done by the supervisor reassigning the member's open items. | **Blocked** | Cannot be exercised. No claims exist on dev (`assignments` → `totalCount: 0` before the probes), the claims read path is broken (`claimSubmissions(first:3)` → `{"errors":[{"message":"An unexpected error occurred","extensions":{"errorType":"UNKNOWN","code":"OPTIMA_UNKNOWN"}}]}` — the `Unknown column 'cs1_0.source'` drift surfacing as a generic error), and there is no member-queue entry point to drive (criterion 2). The mechanism underneath it works — the bulk probe moved two items off member 1109 in one call. |
| 9 | A notification confirms: **[n] items reassigned to [member]**. | **Fail** | The notification is recipient-facing, not a confirmation to the supervisor, and carries neither the count nor the member name. Backend fires `notifyAssignmentStatusChange(assignment, oldAssigneeId, "REASSIGNMENT")` and `("…, "WORK_ITEMS_ASSIGNED")` (`AssignmentServiceImpl.java:497-498`). The card renders `title: "Work Items Reassigned"`, `message: count === 1 ? "Work item reassigned to you." : "Work items reassigned to you."` (`features/notifications/components/cards/queue-management-card.tsx:70-71`) against events `WORK_ITEMS_REASSIGNED_NEW` / `WORK_ITEMS_REASSIGNED_OLD`. There is no supervisor-side confirmation: `grep -n "toast" use-active-claims.tsx` returns nothing. |

---

## What is Blocked, and precisely why

- **Browser verification of the shipped app (127.0.0.1:5182) — blocked at sign-in.** The form posts
  `{username, password, appType:"Vendor"}` to
  `https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/login` and gets
  **`401 {"error":"HTTP 401 Unauthorized"}`**; the page shows *"Invalid email or password. Please try
  again."* The submitted payload was confirmed byte-identical in shape and field lengths to the one
  `tools/dev-login.py` sends (same URL, same realm, same `appType`, same username and password
  lengths) — and that same request from Python returns **200** (tested with Origin
  `https://provider.opt-dev.iohealth.com`, Origin `http://127.0.0.1:5182`, and no Origin: all 200).
  So this is not a credential problem; something about the browser's request is rejected. No DOM or
  screenshot evidence from the shipped UI was obtainable. Retried with the email and with the
  username local part.
- **The prototype (127.0.0.1:5190) does not contain this feature at runtime.** The running app is the
  Teams module only; its own landing copy says *"The Teams module was extracted on its own, so this
  panel's feature did not come with it."* `assignee-picker.tsx` and `selection-dock.tsx` are present
  in `standalone/src` but their only consumer, `rcm-dashboard/components/unassigned-with-assign.tsx`,
  has no reachable route — the dashboard page renders no assign control (`assign-control count: 0`;
  page text matches none of `reassign`/`assign`/`unassigned`). So the reason dialog could not be
  opened in a browser on either app, and criteria 5 and 6 rest on source plus API evidence.
- **Claim data.** `assignments` was `totalCount: 0` before this audit. To exercise the mutation at
  all I self-assigned synthetic work items as the coder and reassigned them as the supervisor (see
  defect D1 — the API accepted work item ids that do not exist). Three rows remain on dev:
  assignments for `X-PROBE`, `X-PROBE-B`, `X-PROBE-C`, plus their `assignment_activity` rows
  (ids 338, 339 and the two bulk rows). **No source file was changed anywhere.**

---

## Departures from the prototype

The prototype is the baseline, and on this story the shipped code **is** the prototype. `diff` of
`standalone/src/features/active-claims/components/assignee-picker.tsx` against
`ui/provider-app/apps/provider/src/features/active-claims/components/assignee-picker.tsx` shows the
shipped file adds only:

- `collectReassignReason?: boolean` — lets a consumer that owns its own reason dialog (Request Auth's
  "Reassign Authorization" modal) suppress this one, so the user isn't asked twice.
- `nameClassName?: string` plus `truncate`/`shrink-0`/`max-w-full` layout classes.

The reason option set, the `isOtherReason` → notes-required rule, and the confirm-button gating are
character-identical in both. `selection-dock.tsx` matches the same way. **No behavioural departure
from the prototype on this story** — except that the prototype's running build no longer surfaces the
feature at all, so the prototype cannot serve as a demonstrable baseline for it.

The one place the prototype is *ahead* of the story is unflattering: its member detail drawer, which
is where AC 2 says reassignment should start, was built read-only.

---

## What the BRD adds beyond the prototype

1. **A supervisor-only permission.** New in the story; the shipped build implements it
   (`MANAGE_ASSIGNMENTS` only). The prototype's picker already had `canManageAssignments`
   gating, so the UI was ready; the backend gate under PR #387 is the new part.
2. **"From a member's queue" as the entry point.** Neither the prototype nor the shipped app offers
   this; both reassign from the claims table.
3. **"Eligible for the item"** as a constraint on the member list. Nothing in either build implements
   eligibility, only `status: ACTIVE`.
4. **A four-option reason set naming "TAT".** The build has seven options and no TAT.
5. **A supervisor-facing confirmation "[n] items reassigned to [member]".** The build notifies the
   assignees instead.

---

## Conflicts — flagged, not resolved

1. **The story says the audit record isn't built; it is.** Dependencies note: *"The audit record
   (who, when, from, to) isn't built yet. Only the reason and notes are stored today."* Verified
   false — `assignment_activity` stores all five facts and has 32 REASSIGN rows on dev. The real
   gap is that no screen reads them. Someone should decide whether AC 7 is therefore satisfied
   (record exists) or not (not visible on the item). **Read as written, it is not satisfied**, which
   is how it is scored above. Needs Ransiki's confirmation and a ticket correction.
2. **Reason set: BRD four vs build seven.** The story names TAT, Coder capacity reached, Coder
   unavailable / on leave, Other — then adds *"(consider the reasons set we have now)"*, which reads
   as sanctioning the existing set. The BRD is the authority and its list is shorter and includes a
   value ("TAT") the build does not have. Not resolved here: either the build drops three options and
   renames "Urgent turnaround" → "TAT", or the story adopts the seven. **Flagged for the business
   team.**
3. **Open question in the story — "Should Team Leads have the same reassignment rights?"** — is still
   open with the client. The build answers it implicitly: only `MANAGE_ASSIGNMENTS` holders. If Team
   Leads do not carry that permission they are excluded today, silently.
4. **Our own "Engineering response" comment (22/11) overstates the build.** Verified against the
   running system:
   - *"restricting the picker to active members eligible for the item"* — only **active** is done;
     eligibility is not filtered anywhere, and the API accepts any id.
   - *"selecting one or many items from a member's queue … built and matching"* — the member's-queue
     entry point **does not exist** in either build.
   - *"the confirmation message … built and matching"* — the message goes to the assignees, not the
     supervisor, and carries no count or member name.
   - *"One gap: the audit record itself. We store the reason and the notes, but not who reassigned
     the item, when, from whom and to whom"* — **this is wrong in our favour's opposite direction**:
     all of it *is* stored. The comment understates the build here while overstating it elsewhere.
     It should be corrected before the client reads it.

---

## Defects outside the acceptance criteria

- **D1 — `selfAssignWorkItems` creates assignments for work items that do not exist.**
  `{"workItemIds":["X-PROBE"],"workItemType":"CLAIM_SUBMISSION"}` → `"Successfully self-assigned 1
  work items"`, and `assignments(filter:{workItemId:"X-PROBE"})` then returns a real row (id 386).
  No existence check. This is how the probe data above came to exist.
- **D2 — `reassignWorkItems` reports success when it moves nothing.** With a work item that has no
  assignment: `{"success":true,"message":"Successfully reassigned 0 work items","totalCount":0}`.
  The loop at `AssignmentServiceImpl.java:452-469` `continue`s past missing assignments and past
  permission failures, and the result is still `success:true`. The client takes that at face value —
  `return !!result.data?.reassignWorkItems?.success` (`use-active-claims.tsx:985`) — so a user can
  be told a reassignment worked when nothing moved.
- **D3 — the audit record's "to whom" is an unresolved id.** `newAssigneeName` is `null` on every
  REASSIGN row, including the 32 historic ones. The resolver passes `null` with the comment
  `// newAssigneeName - will be fetched from user service` (`AssignmentGraphQLResource.java:392`) and
  nothing ever fetches it. `oldAssigneeName` is populated, so an audit screen would read
  "rcm one → 1034". Directly weakens AC 7's "to whom".
- **D4 — capacity and availability are checked and then ignored.**
  `if (!canAssignToCoder(newAssigneeId, workItemIds.size())) { log.warn("… has reached capacity or is
  unavailable, but reassignment will proceed"); }` (`AssignmentServiceImpl.java:448-450`). Relevant
  to AC 3, and to AA-US-007's capacity model.
- **D5 — the reassignment reason is overwritten on the assignment row, not appended.**
  `assignment.setReassignmentReason(reasonText)` and `setNotes(notes)` replace the previous values on
  every move, so the `Assignment` row only ever shows the latest reason. Only `assignment_activity`
  keeps the history — which nothing reads (AC 7).
- **D6 — browser sign-in to the shipped app returns 401 for credentials that work from Python.** See
  Blocked, above. Blocks all UI-level QA on 5182, not just this story.
- **D7 — the claims read path is broken on dev.** `claimSubmissions` → `OPTIMA_UNKNOWN`, the
  `Unknown column 'cs1_0.source'` drift surfacing to callers as a generic "An unexpected error
  occurred" with no field and no code to act on.
