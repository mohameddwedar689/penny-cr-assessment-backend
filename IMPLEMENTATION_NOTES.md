# Implementation Notes

> Fill this in as part of your submission. Aim for 1–2 pages of honest engineering notes — bullet points
> are fine. This document is read alongside your code and is a meaningful part of the evaluation. Delete
> these instructions before submitting.

## 1. What I changed
<!-- A short summary of the changes you made, ideally grouped by task. What bugs did you fix, what did you
implement, and why? -->

- **Task 0 (orient):** Read the brief, README, models/enums, repo, service, state machine, totals, and seed; wrote the domain-model summary below. No code changes.
- **Task 1 (visible failures):** Fixed `round2` to round to the nearest cent instead of truncating (`Math.trunc` → `Math.round`), so fractional line totals like `3 × 6.669 = 20.007` become `20.01`. Completed `LEGAL_TRANSITIONS` for the full flow and tightened `assertTransition` to reject any edge not declared in the table (after the terminal-source check), closing the `DRAFT → APPROVED` hole.

## 2. Domain model
<!-- Describe the domain in your own words: the entities, the state machine, and how transitions are
guarded. A small diagram or table is welcome. -->

A buyer **Organization** owns **Users** (with `cr_{action}_{scope}` policies) and **Purchase Agreements** with a supplier; each agreement has line items, a currency, an end date, and a linked **Budget** whose `balance` constrains spending. A **Change Request (CR)** is raised by a user against one agreement in their org, holds proposed `draftChanges`, and computes `baselineTotal`, `newTotal`, and `delta` from the agreement and draft items. A CR moves through a guarded state machine: `DRAFT → SUBMITTED → PENDING_APPROVAL`, then either `APPROVED → APPLIED` for small deltas or `COMMITTEE_VOTING → COMMITTEE_DECISION → APPROVED/REJECTED` for large ones, with `RETURNED → DRAFT` for rework and `REJECTED`/`CANCELLED` ending a live request. Every transition goes through one helper that checks the declared transition table, mutates the status, and appends an immutable audit entry, so terminal states (`APPLIED`, `REJECTED`, `CANCELLED`) can never change again. Reads and actions are constrained twice: the repo's org-scope choke point limits a caller to their own org, and policy strings plus read scope (`u` own / `w` workspace / `o` org) narrow what they may see or do.

## 3. Invariants I enforce (and how)
<!-- Which properties your implementation guarantees, and where in the code each one is enforced. -->

| Invariant | How it's enforced | Where (file / function) |
|---|---|---|
| Money rounds to the nearest cent | `round2` uses `Math.round`; `lineTotal` and `sumMoney` both compose it | `src/common/money.util.ts` (`round2`, `lineTotal`, `sumMoney`) |
| Only declared transitions are allowed | `assertTransition` rejects terminal sources, then throws `ILLEGAL_TRANSITION` unless `canTransition(from, to)` | `src/change-requests/cr-state-machine.ts` (`LEGAL_TRANSITIONS`, `assertTransition`) |

## 4. Testing strategy
<!-- What did you test and why? What did you deliberately NOT test, and why was that a reasonable cut
given the time budget? -->

-

## 5. Assumptions
<!-- The rules leave some things open to interpretation. Where you had to make a judgment call, state the
decision you made and the reasoning behind it. -->

-

## 6. Where I used AI
<!-- Allowed and expected. Briefly: what you used it for, and how you verified the output. No transcripts
needed. -->

- **Task 0:** AI assistant read the brief/scaffold and drafted the domain summary and an initial task plan. I verified the summary against the enums, types, state-machine table, service stubs, repo choke point, and seed fixtures, and confirmed the baseline test run (2 intentional failures, 3 passing).
- **Task 1:** AI assistant proposed the `round2` fix and the completed transition table. I reviewed the edge set against the brief diagram, confirmed terminal states stay unreachable as sources, and verified the visible suite now passes 5/5.

## 7. What I'd improve with more time
<!-- The riskiest part of your solution, known limitations, and what you'd do next. -->

-
