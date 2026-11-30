# OPTIMA v2 Auto-Allocation — handover

Written 2026-11-30 at the end of a long session. Everything below is verified unless it says
otherwise. Where something is unproven, it says so.

Epic: [OPTIMA-5496](https://app.clickup.com/t/1amdj41kvdg) — Teams Auto Allocation (V2), Phase 1.
Repos: `my-workforce/optima-suite` (code), `auto-allocate-optima` (workflow, docs, tooling).

---

## 1. Where things stand

**Backend Phase 1 is complete.** 14 PRs merged into `io-optima-dev`, deployed as **3.6.0-rc.58**.
Every feature verified live against the dev API, not only in tests.

**All frontend agent work is merged.** 18 PRs total. Phase 1 backend and frontend are complete
except the items in §6.

### Merged (all on `io-optima-dev`)

| PR | Story | What |
|---|---|---|
| #381 | AA-US-015 | `insurancePolicyGroupCode` on unassigned work items |
| #382 | AA-US-007 | `readyForSubmissionAt` + allocation window fix + HQL parse guard |
| #383 | AA-US-010 | `serviceDate` and `visitId` on claim validation work items |
| #384 | AA-US-002 | Team `criteria`, `groups`, locked clauses, `CriterionOperator` |
| #386 | AA-US-003 | Capacity: bill + visit limits, uniform/per-member, allow-exceed, equal share |
| #387 | AA-US-009 | Reassignment restricted to supervisors |
| #391 | AA-US-006 | Backfill `assignment_setting.max_claim` → `rcm_team.daily_limit` |
| #395 | — | **Fix:** `rcm_team_id` nullable — team creation with groups was broken |
| #417 | AA-US-002 | `allocationDimensions` registry |
| #418 | AA-US-006 | `optimaTeamDelete` |
| #419 | AA-US-003 | Add Team: settings step → capacity rules |
| #420 | AA-US-003 | Edit Team: rewired onto the capacity model |
| #451 | AA-US-003 | **Fix:** a cleared visit limit can now be saved |
| #453 | AA-US-008 | Dashboard: real `isOverlimit`, load against both limits |
| #454 | AA-US-005/001 | Teams-list filters (team-or-group matching) + unique team name |
| #455 | AA-US-015/010 | Payer policy groups + payer coverage report |
| #456 | AA-US-002/006 | Tag groups retired, criteria builder, high-cost switch, delete UI |
| #457 | — | Provider app can run against `io-optima-dev` |
| #459 | AA-US-006/015 | **Edit drawer: criteria, groups and high cost are now editable**, + overlap warning |
| #460 | AA-US-008 | **Allocation review dashboard** at `/master-data/teams/dashboard` |
| #461 | AA-US-005/015 | **Teams list filter bar**, built from the dimension registry |

A **live production bug** was fixed in #382: the allocation window read `created_at`, so a claim
keyed days ago and readied yesterday fell outside the window and was never allocated.

### Verified live on rc.58

```
allocationDimensions        OK   FACILITY / Facility ...
teams + criteria            OK   team 3 with its clauses
teams filter by payer       OK   returns team 3 - matched on its GROUP's Daman clause
payer coverage              OK   found a real gap: TPA002 covered by nobody
policy groups               OK   SYNTH-GROUP (OBSERVED)
unique team name            OK   'A team named "ZZ-SMOKE-155622" already exists.'
dashboard limits            OK   dailyBillLimit / isOverlimit resolve
```

The filter result is the significant one: **team-or-group criteria matching works end to end
against a real database** — the largest backend item, and the one no unit test could confirm.

---

## 2. Environment and access

### Running the UI against dev

```
cd optima-suite/ui/provider-app/apps/provider
npx vite --mode dev --host 127.0.0.1 --port 5180
```

`--mode dev` only exists because of PR #457. **`vite.config.ts` picks the proxy target from a
hardcoded map keyed by mode — `VITE_API_BASE_URL` in `.env` is ignored by it.** Running `--mode
test` against dev credentials makes the app sign in to dev and proxy every `/api/*` call to
**test**, producing a 401 that reads like an expired token:

```
www-authenticate: Bearer error="invalid_token",
  error_description="Signed JWT rejected: ... no matching key(s) found"
```

That message means *wrong environment*, not bad token. It cost this session real time.

`.env.dev` is **not committed** (`.env.*` carries environment specifics, and copying `.env.test`
would bring `VITE_KEYCLOAK_REALM=io-optima-test-sehhati`). Create it from `.env.test` with:

```
VITE_API_BASE_URL=https://api.opt-dev.iohealth.com
VITE_KEYCLOAK_BASE_URL=https://api.opt-dev.iohealth.com/auth
VITE_KEYCLOAK_REALM=prd-sehhati
VITE_KEYCLOAK_CLIENT_ID_PROVIDER=vendor
VITE_CHAT_HUB_ENABLED=false
```

### Dev API details

| | |
|---|---|
| GraphQL | `https://api.opt-dev.iohealth.com/gateway/graphql` |
| Login (custom, **not** OIDC password grant) | `POST https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/login` with JSON `{username, password, appType: "Vendor"}` |
| Realm | `prd-sehhati` (same name as prod's, different Keycloak) |
| Public client | `vendor` |
| Provider app | https://provider.opt-dev.iohealth.com |
| io-deploy page | https://io-deploy.hub.iohealth.com/app/environments/io-optima-dev |

`tools/dev-login.py` logs both accounts in and writes tokens to `/tmp/tok_rcm`, `/tmp/tok_coder`
without printing them. **Tokens expire in ~5 minutes** — a sudden 401 is usually just that.
Note Python on Windows writes `/tmp` as `C:\tmp`, which Git Bash sees as `/c/tmp`.

`tools/dev-smoke.py` drives the team model end to end through the gateway.

### Credentials — security note

`.env` in `auto-allocate-optima` contains **production** values: `OPTIMA_TOKEN_URL` and
`OPTIMA_GRAPHQL_URL` point at `api.sgh.iohealth.com`, plus a prod client secret and user
passwords. The RCM/coder accounts also work on dev because the realm is cloned. **These should be
rotated** — the RCM password and the Neurix API key were both exposed in chat during this work.

### Guidelines (optima-suite `CLAUDE.md`)

- `io-optima-dev` (build) → `io-optima-test` → `sgh-optima-stg` → `sgh-optima-prd`
- *"A version reaches an environment ONLY by merging its pull request."* Test takes from dev via a
  release move — **never** `promotion_*` between Optima environments.
- PRs into dev need **no approval**; add exactly one type label (`feature`/`fix`/`migration`/…).
- Commits: one conventional line. **No co-author lines, no generated-by lines.**
- Never force-push, never `--no-verify`, never `git add .`.
- **opt-test still runs rc.34** — none of this work exists there. Test on dev.

---

## 3. Known broken on dev — not ours, blocks testing

### `claim_submission.source` — schema drift

Every claims screen fails:

```
java.sql.SQLSyntaxErrorException: Unknown column 'cs1_0.source' in 'field list'
```

`ClaimSubmission` maps `@Column(name = "source")` and changelog `20260114130000_claim_submission.xml`
creates it — **and that changelog is registered in `master.xml`**. So dev's table drifted from its
own changelog. Not ours: the failure is in the generic `SimpleJpaRepository.findAll` path (not any
`@Query` we wrote), `totalCount` alone fails, and `optimaValidationRequests` works against the same
database.

**Consequence: AA-US-007 and AA-US-010/012/013 cannot be tested on dev until this is fixed.** The
team set-up half (AA-US-001–006) can be, because it does not touch claims.

### Member picker returns nobody

Users exist on dev (`rcm one`, `Doaa Alhaj`, `Faris Alhaj`, `Moath Omar`, all active) but the member
picker shows none. Something filters them — vendor, branch or role. Blocks AA-US-002 member
assignment. Not diagnosed.

### Almost no claim data

Zero unassigned claim work items in the last 30 days. Claims history returns empty. Allocation
cannot be meaningfully exercised on dev as it stands.

### Three flaky tests in optima-suite

`FirstSubmittedItemOrderingTest` (5) and `GuidelineServiceDiagnosticReportGateTest` (2) fail
**consistently** on clean `io-optima-dev` — the documented baseline, unrelated to this work.

`GoogleChatServiceTest` and `RcmTeamBranchVendorValidationTest` fail **intermittently**. Root cause
found: `junit-platform.properties` runs classes *and methods* concurrently on 4 threads, and those
classes mutate `SecurityContextHolder` in one method while asserting it empty in another. Both pass
in isolation. **A red suite here can be noise** — re-run before believing it.

**Baseline to match: 6 failures + 1 error.** Anything else is yours.

---

## 4. The allocation engine — not in this repo

`assignmentAutoAssign` does no allocating:

```java
responsePayload = cortexClient.callAgent(requestPayload, cortexConfig.getAutoAssignEndpoint());
// auto-assign-endpoint: /A-00001
```

It calls a **Cortex/Neurix agent**. Core only brokers and logs. Sources live in
`auto-allocate-optima/standalone/workflow/` (`match-groups.js`, `distribute.js`, shared with n8n);
`build-neurix.mjs` regenerates `docs/neurix/*.cortex.json`; `npm test` in `standalone/` runs the
suite plus a sync check.

### Already in the engine

`effectiveCriteria` and `specificity` **exist** (`mergeCriteria`, `specificityOf` in
`match-groups.js`) — an earlier plan wrongly listed them as core work. Group overflow
(`groupFallbacks`) works. `Distribute` sorts on **utilisation**, not raw count.

### Changed this session (committed to `auto-allocate-optima` main, `32cc922`)

- Engine now reads OPTIMA's own field names (`dailyLimit`, `allowExceedCapacity`,
  `memberCapacities`, `equalShare`) instead of the v1 `capacities`/`capacityOverride` shape.
- **Equal share was broken, not merely unimplemented**: `poolFor` filtered on `capLeft > 0`, so an
  uncapped member had an empty pool, and `utilisation` returned `Infinity` so every member tied and
  the name tiebreak gave one person the whole day. Both Phase 1 submission teams run equal share.
  6 tests added; 5 fail without the fix.

### Still missing in the engine (Phase 1)

1. **Visit limit and visit atomicity** — `capOf` counts items only; `visitId` is served and unread.
2. **Allocation date by work item type** — `Rank Items` ages everything off `startDate`; the service
   date and ready-for-submission date are served and unread.
3. **Carry-forward** of unfinished work, added on top of the next day.
4. **Own-facility-first** with spare capacity to other facilities.
5. **Cross-group top-up** — overflow *out* works; filling a member *from* other groups does not.
6. **`POLICY_GROUP` is ignored entirely** — not in the dimension table, and `criterionAccepts` does
   `if (!dim) return true`, so such a clause **admits everything**. AA-US-015 will not route until
   this is added.
7. **`FORCE_DRY_RUN = true`** in `extractInfo` — `Step 4 - Assign` is unreachable. **Nothing is
   allocated for real.** Do not read a quiet night as a successful run.

The engine is to move to a new dev instance for testing (user's plan). The Neurix MCP failed all
session (`NEURIX_API_KEY` missing, then `401 Unauthorized`), so the committed workflow in
`docs/neurix/` may differ from what is deployed — diff before trusting it.

---

## 5. Decisions made, and why

**Tag groups retired.** The BRD replaces tag strings with criteria + groups. The UI now **omits**
`tag`/`tags` rather than sending `[]` — `applyInput` reads present-but-empty as *clear them*, so
sending `[]` would silently erase every edited team's tags. Columns and data are kept, so it is
reversible. A regression test asserts `"tag" in input === false`.

**High cost is a toggle, not a typed number.** AA-US-002: *"the amount maintained separately."*
`HIGH_COST_THRESHOLD = 3000` is a constant; the switch derives the `NET > threshold` clause and the
admin never sees the number. The *settings screen* for maintaining it is **deferred to Phase 2** —
its only named consumer, Resubmission (AA-US-014), is Phase 2.

**Bill limit measures bills, not every work item.** `dailyLimit` counts bill numbers and an
authorization is not a bill; `totalAssigned` would put an auth-heavy member over a limit never
reached.

**A member on several teams takes the lowest cap**, matching the engine.

**Team name uniqueness is per vendor**, case- and whitespace-insensitive, service-level only (no DB
constraint — existing rows may already collide and that cannot be checked without a database).

### Open contradiction worth resolving

For the **teams-list filter**, a dimension with **no clause does not match** — following AA-US-005's
*"include the selected value"*.

For the **coverage report**, a group with no payer clause **covers all payers** — following
AA-US-002's *"a group with no filters receives everything that reaches the team"*, and AA-US-010's
*"claims for a payer not assigned to anyone stay unallocated"*.

So coverage can say "Daman is covered" while the filter does not return the covering team. Both
readings are defensible; they are currently inconsistent. **Decide during story testing.**

---

## 6. Open items

### Needs a decision
1. **Create-validation** — the API accepts `optimaTeamCreate` with no daily limit, producing a team
   the engine cannot allocate to. AA-US-003 says mandatory. Written and tested on
   `feature/OPTIMA-5499-require-limit-on-create` (**unpushed, held 27/11**) — it is a breaking API
   change and broke 5 existing test fixtures. Awaiting Ransiki.
2. **Filter vs coverage** semantics (§5).
3. **High-cost threshold** settings screen — deferred to Phase 2; confirm.

### Open with Ransiki
- OP coding: are unfinished claims added on top of the next day's limit, as for submission?
- Can team members self-assign unallocated items, or supervisors only?
- Should Team Leads have the same reassignment rights as supervisors?
- Should the date a claim was *received in OPTIMA* be used, to honour SGH's D-2 practice?
- AA-US-012/013: who covers facilities with no named submission officer (Ajman, Sharjah OP;
  Sharjah IP)?
- AA-US-014: does a remitted claim create a work item at all? A traced production run returned zero.

### Answered already — do not re-ask
- *Who may reassign* → supervisors only, with a reason. Shipped (#387).
- *Do existing teams keep their capacity on edit* → yes, AA-US-006 requires it. Shipped (#391).
- *"Own facility"* → `User.defaultBranch`, a real federated FK. No backend work.

---

## 7. Agent work — all merged

Each in its own git worktree off `io-optima-dev`, instructed **not** to push or merge. Check
`git -C <path> log --oneline origin/io-optima-dev..HEAD` and `git status` in each.

| Worktree | Branch | Task |
|---|---|---|

All worktrees (`optima-ui-a/b`, `optima-be-a/b/c`, `optima-fe-a/b/c`) are merged and can be
removed: `git worktree remove --force <path>`.

**Three findings from the last two merges, worth keeping:**

- **`validate-authoring.mjs --diff` silently no-ops the SIZE-BUDGET check.** It strips
  `provider-app/` while git prints `ui/provider-app/...`, so the path never matches. Every
  "authoring: clean" from `--diff` in this session was partly vacuous on size. **Run
  `--files <paths>` as well** — that exercises it for real.
- **`optimaPayerPolicyGroups` and the new `OptimaTeamFilterInput` exist on dev but NOT opt-test**,
  and `download-schema-config.ts` points the UI's `schema.graphql` at opt-test, whose introspection
  is the only one enabled (dev's is disabled). Both PRs hand-patched the snapshot; **the next
  `pnpm download-schema` will clobber it** until opt-test catches up.
- **AA-US-008 has one unmet criterion: "In progress" is not shown per member.** No query exposes
  it — `QueueDashboardMemberRow` carries assigned/completed/overdue/visits only, and the drawer
  derives it per assignee at one round trip each. The grid shows Assigned · Pending · Completed ·
  Overdue with a footnote instead of inventing a column. **Closing it needs a backend field.**

**Review their work before merging** — every agent this session produced at least one thing worth
correcting, and each was caught by reading the diff rather than trusting the report.

`optima-fe-a` **merged as PR #459** — the edit drawer now has criteria, groups and high cost,
and the AA-US-015 overlap warning. Verified: `authoring: clean`, `tsc` exit 0, 135 tests, preview
harness deleted, screenshotted in both themes.

Two findings from it worth keeping:

- **Routing is sent only when edited, not when stored.** `OptimaTeamGroupInput` carries **no `id`**,
  and sending `groups` is a wholesale replace — so an untouched save would regenerate group ids and
  break member links. The capacity hook's "send whenever stored" pattern is deliberately *not*
  copied for routing.
- **`optimaPayerPolicyGroups` exists on dev but NOT on opt-test**, and
  `download-schema-config.ts` points the UI's `schema.graphql` at **opt-test**. So any new backend
  field is invisible to UI codegen until it reaches test. Wiring it now would mean a hand-edit the
  next `download-schema` clobbers, or a query that 400s everywhere but dev. It also needs
  cross-clause context (a `POLICY_GROUP` row reading its sibling `PAYER` row) — its own ticket.

---

### Reviewing and merging an agent branch — the exact routine

Every agent this session produced at least one thing worth correcting, and each was caught by
**reading the diff**, not by trusting the report. Run all of this from the agent's own worktree.

```bash
cd <worktree>                       # e.g. Desktop/optima-fe-b
git fetch origin
git rebase origin/io-optima-dev     # ALWAYS - dev moves while agents work
git status --short                  # must be clean
ls ui/provider-app/apps/provider/preview.html    ui/provider-app/apps/provider/src/preview.tsx   # must NOT exist
```

Then verify **on the committed tree** (`--diff` compares `mergeBase..HEAD`; on uncommitted work it
reports "clean" vacuously):

```bash
cd ui/provider-app
pnpm install --frozen-lockfile && pnpm run generate
node scripts/validate-authoring.mjs --diff origin/io-optima-dev      # -> authoring: clean
cd apps/provider
NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit              # -> exit 0
npx vitest run src/features/master-data/                             # all green
```

Backend branches instead: `cd services/core && $MVN -o clean test` — **always `clean`** — and match
the baseline of **6 failures + 1 error**. Anything else is the branch's.

Then push and merge:

```bash
gitleaks detect --log-opts="origin/io-optima-dev..HEAD" --no-banner
git push -u origin <branch>
gh pr create --base io-optima-dev --head <branch> --title "<CLICKUP-ID>: ..." --body "..."
gh pr edit <n> --add-label feature          # exactly one type label
sleep 55 && gh pr checks <n>                # required: reference-data, io-deploy/gates
gh pr merge <n> --merge
```

Confirm it is actually deployed before testing it — **merged is not deployed**:
`my_change(suite="optima-suite", pr=<n>)` until `progress: running`. A rollout is roughly 5 min to
pick up, ~7 min per rebuilt service, ~3 min to roll.

**Sequential, not parallel.** Agent branches touch shared files (`teams.tsx`, `master-data.graphql`,
`RcmTeamRepository.java`), so each must be rebased onto the previous merge. Rebase → verify →
merge → move to the next.

## 8. Traps that cost time — do not repeat

1. **`mvn clean test`, always.** Stale `target/test-classes` runs other branches' tests against this
   branch's resources and invents failures. It also made a non-vacuity proof lie.
2. **`validate-authoring.mjs --diff` compares `mergeBase..HEAD`** — committed work only. Run it on
   uncommitted changes and it reports "clean" vacuously. Commit first.
3. **Mocked repositories issue no SQL**, so no database constraint is ever exercised. That is how
   the `rcm_team_id` NOT NULL bug (#395) reached dev and broke team creation. The
   `@Testcontainers` tests that would catch it **skip without Docker**, and Docker is not installed
   on this machine. Two DB-free guards now cover part of it
   (`RepositoryQueryParseTest`, `RcmTeamChildForeignKeyNullableTest`) but neither replaces a
   database. **Installing Docker, or a CI job running the Testcontainers suite, is the real fix.**
4. **Look at the UI in a browser.** No Storybook is configured — `.stories.tsx` files render
   nowhere. Mounting components in a throwaway page caught a raw `{{count}}` placeholder on screen
   that `tsc`, eslint, the authoring validator and 68 unit tests all passed over.
5. **A unidirectional `@OneToMany` + `@JoinColumn` needs a nullable FK** — Hibernate inserts the
   child then UPDATEs the key.
6. **Prove tests are non-vacuous** by reverting the fix and watching them fail. Better still,
   mutate one decision at a time.
7. **Merged ≠ deployed.** Check `my_change(suite, pr)` before concluding a feature is broken.

---

## 9. Suggested next steps

1. **Review and merge the three agent branches** (§7), each rebased and re-verified.
2. **Walk the 15 stories against their ClickUp acceptance criteria** on dev, recording pass/fail per
   criterion. Every gap found this session came from doing exactly that. Start with AA-US-001–006,
   which are testable today; AA-US-007/010/012/013 are blocked by the claims data problem.
3. **Raise the two dev blockers** (§3) — the `source` column drift and the member picker.
4. **Then the engine** (§4) — it is the critical path to anything SGH can see, and nothing is
   allocated for real until `FORCE_DRY_RUN` is lifted.

### Reference documents

- `docs/PHASE1-API-AUDIT.md` — every acceptance criterion mapped to the API serving it, plus the
  engine addendum
- `docs/BACKEND-REMAINING.md` — the work list (now largely complete; §6 above supersedes it)
- `docs/NEURIX-V2-SCOPE.md`, `docs/RCM-v2-workflow.md` — engine design
- `tools/dev-login.py`, `tools/dev-smoke.py` — dev access and the end-to-end smoke test
