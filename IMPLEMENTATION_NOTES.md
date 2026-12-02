# Implementation Notes

## 1. What I changed

- **Task 0 (orient):** Read the brief, README, models/enums, repo, service, state machine, totals, and seed; wrote the domain-model summary below. No code changes.
- **Task 1 (visible failures):** Fixed `round2` to round to the nearest cent instead of truncating (`Math.trunc` → `Math.round`), so fractional line totals like `3 × 6.669 = 20.007` become `20.01`. Completed `LEGAL_TRANSITIONS` for the full flow and tightened `assertTransition` to reject any edge not declared in the table (after the terminal-source check), closing the `DRAFT → APPROVED` hole.
- **Task 2 (approval flow):** Implemented `sendForApproval`, `approve`, `returnToDraft`, `reject`, and `apply` behind a shared policy/status/agreement helper layer. `sendForApproval` recomputes totals before routing; `|delta| <= 1000` goes to `PENDING_APPROVAL`, larger deltas continue to `COMMITTEE_VOTING` with committee state initialised. `apply` revalidates the recomputed delta against the linked budget and throws `INSUFFICIENT_BUDGET` before mutating anything, then debits positive deltas, updates the agreement, marks `APPLIED`, and bumps the version. Returns reset approvals/committee; reject touches no budget.
- **Task 3 (committee):** Implemented `castVote` for committee members only (policy + membership + one-vote-per-member checks) and a resolver that requires a strict majority of members to approve **and** the head to confirm. A head `REJECT` vetoes immediately; a rejection also resolves early once a majority becomes arithmetically impossible. Resolution runs `COMMITTEE_VOTING → COMMITTEE_DECISION → APPROVED/REJECTED`, records `resolvedAt`, and audits each step plus the vote itself.
- **Task 4 (permissions/scoping):** Fixed `CrRepo.findOne` so it honors the org choke point instead of returning any org's CR. Gated `get`/`recomputeTotals` on a `cr_r_*` policy and applied the caller's highest read scope (`o` all org, `w` workspace, `u` own). `list` now filters by read scope too. Every action continues to go through `assertPolicy` with `u`/`a`/`x` scoped matching.
- **Task 5 (tests):** Added six new suites (73 tests total, including the two provided suites) covering money rounding, the complete transition table, the approval/apply flow, committee routing and resolution, cross-org/read-scope permissions, and the judgment calls from §5. Tests build on a deep-cloned seed per case and assert on both state and audit/timeline entries. No production code changed in this task.

## 2. Domain model

A buyer **Organization** owns **Users** (with `cr_{action}_{scope}` policies) and **Purchase Agreements** with a supplier; each agreement has line items, a currency, an end date, and a linked **Budget** whose `balance` constrains spending. A **Change Request (CR)** is raised by a user against one agreement in their org, holds proposed `draftChanges`, and computes `baselineTotal`, `newTotal`, and `delta` from the agreement and draft items. A CR moves through a guarded state machine: `DRAFT → SUBMITTED → PENDING_APPROVAL`, then either `APPROVED → APPLIED` for small deltas or `COMMITTEE_VOTING → COMMITTEE_DECISION → APPROVED/REJECTED` for large ones, with `RETURNED → DRAFT` for rework and `REJECTED`/`CANCELLED` ending a live request. Every transition goes through one helper that checks the declared transition table, mutates the status, and appends an immutable audit entry, so terminal states (`APPLIED`, `REJECTED`, `CANCELLED`) can never change again. Reads and actions are constrained twice: the repo's org-scope choke point limits a caller to their own org, and policy strings plus read scope (`u` own / `w` workspace / `o` org) narrow what they may see or do.

## 3. Invariants I enforce (and how)

| Invariant | How it's enforced | Where (file / function) |
|---|---|---|
| Money rounds to the nearest cent | `round2` uses `Math.round`; `lineTotal` and `sumMoney` both compose it | `src/common/money.util.ts` (`round2`, `lineTotal`, `sumMoney`) |
| Only declared transitions are allowed | `assertTransition` rejects terminal sources, then throws `ILLEGAL_TRANSITION` unless `canTransition(from, to)` | `src/change-requests/cr-state-machine.ts` (`LEGAL_TRANSITIONS`, `assertTransition`) |
| Terminal states are immutable | `requireStatus` and the single `transition` helper both reject terminal sources | `src/change-requests/cr-service.ts` (`requireStatus`, `transition`) |
| Every state change is audited | All mutations route through `transition`, which appends `{action, byUserId, at, note}` | `src/change-requests/cr-service.ts` (`transition`) |
| Budget is never overspent | `apply` recomputes totals and checks `delta > 0 && balance < delta` before any mutation | `src/change-requests/cr-service.ts` (`apply`) |
| CRs stay inside their org | `CrRepo.findOne` filters by `orgCode`; `getOrThrow` re-checks | `src/change-requests/cr-repo.ts` (`findOne`), `cr-service.ts` (`getOrThrow`) |
| Committee approval needs majority + head | `resolveCommitteeIfDecided` requires `Math.floor(members/2)+1` approvals and a head `APPROVE`; head `REJECT` or impossible majority rejects | `src/change-requests/cr-service.ts` (`resolveCommitteeIfDecided`) |
| One vote per committee member | `castVote` rejects a second vote and non-member voters | `src/change-requests/cr-service.ts` (`castVote`) |
| Read scope is honored | `get`/`list` require `cr_r_*` and filter via `canRead` (`o`/`w`/`u`) | `src/change-requests/cr-service.ts` (`canRead`, `get`, `list`) |

## 4. Testing strategy

- **Isolation:** `test/helpers.ts` deep-clones the whole seed per test (`makeHarness`) because the seed and repo share nested objects. This keeps budget/agreement/CR mutations from leaking between tests.
- **`cr-money.spec.ts`:** nearest-cent rounding (positive and negative), float-drift-free summing, fractional line totals, and a full baseline/new/delta calculation.
- **`cr-state-machine.spec.ts`:** asserts the table contains exactly the expected edges, exercises every legal edge, representative illegal edges, all terminal sources, and the tagged `BusinessError` codes.
- **`cr-service-flow.spec.ts`:** submit → send routing, the exact-threshold boundary (1000 stays single-approver), large-delta committee routing, approval guards, apply's budget debit/agreement update/version bump, insufficient-budget leaving state untouched, negative delta not refunding, return resetting progress, reject, and terminal immutability.
- **`cr-committee.spec.ts`:** majority-plus-head approval, majority-only and head-only non-resolution, head veto, early rejection when a majority is impossible, non-member/policy denials, duplicate vote, wrong status, and applying a committee-approved CR.
- **`cr-permissions.spec.ts`:** cross-org read/action denial, missing read policy, `u`/`w`/`o` read scopes, and `u`/`w` action scopes.
- **Deliberately not tested:** HTTP/controller wiring, a real database, true concurrency and version-conflict handling, multi-currency conversion, and the Task 6 UI (skipped for the backend variant). Those are outside this scaffold or require infrastructure not present.

## 5. Assumptions

- **Threshold boundary:** `|delta| === COMMITTEE_DELTA_THRESHOLD` stays with a single approver (`<=`), matching the brief and README; only strictly greater deltas route to committee. Tested at exactly 1000.
- **Negative deltas:** applying a CR only consumes budget when `delta > 0`; a negative delta does not credit the budget. The brief only defines consumption for positive deltas, and silent refunds would be a separate business decision.
- **Apply updates the agreement:** on apply I write `draftChanges.lineItems`/`newEndDate` onto the agreement and set `agreement.total = newTotal`, because applying an amendment should leave the agreement reflecting it. The CR version increments on apply.
- **Routing vs single approval:** large CRs are routed during `sendForApproval`. If a large-delta CR somehow sits in `PENDING_APPROVAL`, `approve` refuses with `VALIDATION` rather than silently single-approving it.
- **Return/reject permissions:** `returnToDraft`, `reject`, `approve`, and `castVote` use `cr_a_*`; `submit`/`sendForApproval` use `cr_u_*`; `apply` uses `cr_x_*`. Return resets `approvals` and `committee`.
- **Reject reachability:** `REJECTED`/`CANCELLED` are only reachable from pre-approval live states (not from `APPROVED`), tightening the brief's "any non-terminal" shorthand so an approved CR cannot be rejected instead of applied.
- **Committee config required:** routing a large delta without committee configuration throws `VALIDATION` before any state mutation.
- **Committee voting rules:** a strict majority means `Math.floor(members/2)+1` of the configured members; the head must be a member and must vote `APPROVE` to confirm. A head `REJECT` is an immediate veto, and rejection resolves early once the remaining votes cannot produce a majority. Votes are final (no vote changes), one per member.
- **Vote audit:** each vote appends a `CAST_VOTE` audit entry even before the status changes; the two resolution transitions append their own `RESOLVE_COMMITTEE` entries.
- **Read failures:** a caller with no read policy gets `FORBIDDEN`; a caller whose read scope does not cover an existing CR gets `NOT_FOUND` so the service does not reveal that an out-of-scope CR exists.

## 6. Where I used AI

- **Task 0:** AI assistant read the brief/scaffold and drafted the domain summary and an initial task plan. I verified the summary against the enums, types, state-machine table, service stubs, repo choke point, and seed fixtures, and confirmed the baseline test run (2 intentional failures, 3 passing).
- **Task 1:** AI assistant proposed the `round2` fix and the completed transition table. I reviewed the edge set against the brief diagram, confirmed terminal states stay unreachable as sources, and verified the visible suite now passes 5/5.
- **Task 2:** AI assistant drafted the action implementations and helper layer. I reviewed the order of validation vs. mutation (especially budget check before debit), checked that every status change goes through `transition`, and confirmed the existing suite still passes.
- **Task 3:** AI assistant proposed the vote tallying and resolution logic. I checked the majority arithmetic (including the 2-member seed, where both must approve), the head veto/confirmation paths, and that resolution uses only declared transitions.
- **Task 4:** AI assistant identified the unscoped `findOne` leak and drafted `canRead`/read-scope filtering. I verified the scope precedence (`o` > `w` > `u`), the 403-vs-404 choice for reads, and that the org choke point now backs every `getOrThrow` call.
- **Task 5:** AI assistant drafted the test suites and the deep-clone harness. I reviewed the scenario list against the brief and §5, confirmed each judgment call has an explicit test, and ran the full suite and lint locally. Judgment calls in §5 are my own decisions, recorded as they were made so they can be defended and changed in the follow-up.

## 7. What I'd improve with more time

The riskiest part is the in-memory data layer: `findOne` returns the stored object and `save` shallow-copies it, so nested `audit`/`approvals`/`committee` arrays can alias between caller and store. It is fine for this single-threaded exercise, but at scale I would clone on read/write, enforce the `version` field as an optimistic-concurrency check (returning `CONFLICT` on stale writes), and make `apply`'s budget/agreement/CR updates transactional so a failure cannot leave partial mutations. I would also add an explicit `cancel` action to match the `CANCELLED` transitions, make money handling currency-aware, and add property-based tests for rounding and state-machine edge coverage.
