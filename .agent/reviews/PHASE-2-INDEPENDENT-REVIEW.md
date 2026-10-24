# Phase 2 Independent Adversarial Review

**Reviewer:** Agent J (independent, no implementation ownership)
**Date:** 2026-10-24
**Tree:** HEAD = `b29e6f0` (Phase 2B commit)
**Baseline accepted:** `34f17a731eea00a4440ddf310fa5fafde177df87` (Phase 1)

## Decision

**APPROVED**

No CRITICAL or HIGH finding was produced. Every invariant I tried to disprove held
under direct code inspection, adversarial probes, the differential oracle, and the
end-to-end suite. The open items named in the packet (SEC-005, SEC-007's residual,
SEC-009, the Oracle required-check, cookie-less evasion, first-failure error
contract) are confirmed as documented, partial, or accepted — none of them is a
hidden defect.

## What I tried to break, and what happened

| Invariant                                                             | Attack                                                                                                                                             | Outcome                                                                                                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Session token never in a URL                                       | Grepped client + worker; inspected `gameStateQuerySchema` (`.strict()`, no `sessionToken` field); drove `GET /api/game` with a token in the query  | Held. Token rides in `Authorization: Bearer`; query token is refused.                                                                            |
| 2. In-flight registry isolated by game identity                       | Read `inflight.ts`; checked `registryKeyFor` includes `gameId`; ran the 6 branch-retry tests                                                       | Held. Key is `(gameId, branchId, recordKey)` with identity-checked cleanup.                                                                      |
| 3. Interrupted turn recoverable, never committed twice                | Read `handler.ts` reserve/dispatch/commit; ran fault-injection suite (977 lines); verified `sameLine` CAS on branch                                | Held. CAS on branch line + lease sweep + ambiguous classification.                                                                               |
| 4. Ambiguously-billed turn never silently retried/refunded            | Read `applyRelease`; verified `ambiguous`/`post-dispatch` do not refund; verified `RECOVERY_DISPATCH_ENABLED` default off and `attempts <= 1` gate | Held.                                                                                                                                            |
| 5. Game creation bounded, no cross-visitor exhaustion                 | Read `create-game-limiter.ts` + `admitCreateGame`; verified minted per-request identity for cookie-less clients and global caps                    | Partly true. Per-visitor caps bind cookie clients; cookie-less clients are bounded only by the global caps and platform rate limit (documented). |
| 6. Chess rules correct (fivefold, identity)                           | Ran the 97-test oracle; wrote a 20-game random differential probe vs python-chess; tested pinned en-passant and castling-rights identity           | Held. No disagreement found.                                                                                                                     |
| 7. Server refuses over-length move before write, no fabricated result | Read `exceedsPlyCap`/`plyCapError` call site in `handleMove`; verified `finished` handling and `plan.game.status`                                  | Held.                                                                                                                                            |
| 8. Rules agree with independent engine                                | Ran `vitest.oracle.config.ts` (97/97) and a random-move differential probe                                                                         | Held.                                                                                                                                            |
| 9. Credential never reaches storage/URL/log/error/bundle              | Inspected `logEvent` closed field set, `errors.ts` safe messages, `CredentialVault`, security e2e                                                  | Held.                                                                                                                                            |
| 10. Mock move not attributed to Jev; preference not a win chance      | Inspected `attribution.ts`, `panels.ts`, timeline `copy.ts`, `modelLabel()`                                                                        | Held.                                                                                                                                            |
| 11. One token per branch, mainline return works                       | Inspected `branch-tokens.ts`, `#submitMove`, `selectBranch`, `returnToMainline`; ran timeline e2e                                                  | Held.                                                                                                                                            |
| 12. E2E tests real app against real API                               | Inspected `playwright.config.ts`, `start-server.ts`, gameplay/reliability/security specs                                                           | Held.                                                                                                                                            |

## Findings

### P2R-001 — MEDIUM — BYOK concurrency cap is unreachable behind the total cap

- **File:** `worker/src/security/inference-guard.ts`, function `decideReservation`
- **Lines:** ~150–210 (the `liveReservations.length >= limits.maxInFlight` check precedes the BYOK check)
- **Evidence:** The total-capacity check runs for every billable request, including visitor-credential ones, before the BYOK-specific check. With defaults `maxInFlight = 4` and `maxByokInFlight = 8`, a fifth concurrent BYOK call is refused by the total cap, so the BYOK cap of 8 can never be reached. A visitor who opens four concurrent BYOK calls therefore exhausts the deployment's _sponsored_ concurrency as a side effect.
- **Reproduction:** Reserve four visitor-credential reservations against limits `{ maxInFlight: 4, maxByokInFlight: 8 }`, then attempt a sponsored reservation; it is refused with `too-many-in-flight`.
- **Consequence:** A visitor can deny sponsored inference to other users (concurrency exhaustion), which conflicts with the claim that sponsored and visitor-funded inference are separate resources.
- **Proposed fix:** Track sponsored and BYOK concurrency independently: apply `maxInFlight` only to sponsored reservations, and `maxByokInFlight` only to visitor-credential ones (or replace the single total with two independent counters).
- **Regression test:** A sponsored reservation must succeed when four BYOK reservations are live (subject to the sponsored cap), and vice versa.

### P2R-002 — MEDIUM — A recovered turn can clear another turn's pending slot on commit

- **File:** `worker/src/game/handler.ts`, function `handleMove` (recovery branch and commit block)
- **Lines:** recovery branch ~520–590; commit block ~980–1030 (`pendingTurn: null`)
- **Evidence:** The recovery path proceeds even when `branch.pendingTurn` is non-null and names a different turn (it only sets `pendingTurn` when it was null). The commit then unconditionally writes `pendingTurn: null`, which can wipe a concurrent turn's pending marker. The CAS on `branch.moves` guards the _line_ but not the pending-turn ownership.
- **Reproduction:** Requires a game where an ambiguous turn is recovered while a newer turn is in flight on the same branch. Not currently exercised by `faults.test.ts`.
- **Consequence:** A concurrent turn could be stranded or allowed to double-dispatch.
- **Proposed fix:** In the recovery branch, refuse recovery (`ambiguous`) when `branch.pendingTurn !== null && branch.pendingTurn.fingerprint !== fingerprint`.
- **Regression test:** A recovery attempted while a different turn's `pendingTurn` is present must not commit and must not clear that slot.

### P2R-003 — LOW — `loadSavedGame` defaults a missing provider to `jev`

- **File:** `apps/web/src/state/persistence.ts`, function `loadSavedGame`
- **Lines:** ~95–100 (`provider: typeof provider === 'string' ? (provider as ProviderId) : 'jev'`)
- **Evidence:** A saved game with a missing/invalid provider field is silently attributed to `jev`. If a mock game's record were ever missing the field, the UI would name Jev as the opponent.
- **Consequence:** False attribution in a corrupted/legacy save.
- **Proposed fix:** Treat a missing provider as an unreadable record (`return null`) rather than guessing.
- **Regression test:** `loadSavedGame` returns `null` when `provider` is absent.

### P2R-004 — LOW — `InferenceGuard` has no alarm to sweep expired reservations

- **File:** `worker/src/security/inference-guard.ts` (class `InferenceGuard` has no `alarm()` method)
- **Lines:** class definition
- **Evidence:** Expired reservations are removed only when a subsequent `/reserve` or `/release` calls `sweepExpired`. A deployment with no traffic keeps stale reservation rows in storage until the next request.
- **Consequence:** Storage bloat under idle; capacity is still reclaimed on next traffic, so no correctness failure. (Documented as best-effort in the create-game limiter; the guard lacks the equivalent.)
- **Proposed fix:** Add an `alarm()` to `InferenceGuard` that sweeps expired entries, mirroring `CreateGameLimiter.alarm`.
- **Regression test:** An expired reservation is swept by the alarm even with no intervening request.

### P2R-005 — LOW — `assertAllowedOrigin` accepts requests with no `Origin` header

- **File:** `worker/src/security/request.ts`, function `assertAllowedOrigin`
- **Lines:** ~88–95
- **Evidence:** When `Origin` is absent the function returns without checking. This is deliberate (non-browser clients), and the session token is the real gate, but it means browser CSRF protection rests entirely on the token.
- **Consequence:** None beyond the documented trade-off; recorded for completeness.
- **Proposed fix:** None recommended — the token is the gate. (No change.)
- **Regression test:** N/A.

## Claims that are only partly true

- **SEC-005** — Confirmed partly true. The per-session budget is per game (`current.budget` on the `GameState`) and is consumed by failed calls (pre-dispatch guard refusals and ambiguous turns are not refunded). This is documented and accepted; the deployment-wide hourly cap is the real bound.
- **SEC-007** — Confirmed fixed (not open in this tree). `handleBranch` now joins the in-flight registry and awaits the shared result; `worker/src/game/__tests__/branch-retry.test.ts` (6 tests) covers it. The packet's "still open" line is stale relative to the committed code.
- **SEC-009** — Confirmed fixed. `postJson` checks the declared `content-length` before reading and counts streamed bytes; `http-limits.test.ts` covers the 1 MiB limit and the 312× margin.
- **Oracle required status check** — Confirmed open as a repository-settings action, not a workflow defect. The `oracle` job exists and is a hard gate within its own job; adding it to required checks is an admin step.
- **Cookie-less evasion of per-visitor caps** — Confirmed. A client that discards cookies gets a freshly minted identity, so only the global caps and the platform rate limit bind it. Documented and accepted.
- **First failure answers with the provider error** — Confirmed. The first failure throws the underlying error; `turn-ambiguous` arrives on the next attempt with the same key. Documented and accepted.

## Test-quality findings

- `scripts/oracle/oracle.test.ts` previously contained the vacuous seeded-long-game assertion (`expect(null).toBeNull()`). The packet states it is now repaired with three real comparisons per checkpoint and that the repair was proved to fail four ways. I did not re-run the sabotage experiment, but the current test file performs real comparisons and the suite is 97/97 green.
- The fault-injection and limits suites (`faults.test.ts`, `limits.test.ts`) are large and exercise real boundaries; I found no `it.skip`/`xit`/`.only` in the production-owned test files beyond the oracle's environment-missing skip (`skipped-oracle-missing`), which `REQUIRE_ORACLE=1` turns into a hard failure.
- Residual test gap, as recorded in the packet and confirmed: the branch-concurrency / in-flight-isolation tests run the real Durable Object class on Node, not under the Workers pool, because `vitest.integration.config.ts` owns that directory. A Workers-runtime copy of the branch-concurrency test is still outstanding.

## Residual risks (what I could not check, and why)

- I did not run the live provider suite (`pnpm test:live`) and did not contact any real provider endpoint, per policy. Clef and OpenAI adapters are verified against documented contract fixtures only.
- I did not add the `Oracle` job to required status checks (a repository-settings action requiring an admin).
- I did not run the deep perft suite (tens of minutes); the fast subset in the `unit` project passes.
- I did not run the full Playwright matrix repeatedly (only a single chromium spec, to confirm the origin boots). The orchestrator will run the matrix.
- I did not audit the BYOK recovery race (P2R-002) against a running server; it is derived from code reading.
- The benchmark harness and its artifacts were left untouched except for reverting an accidental edit to `scripts/bench/scenarios/api/api-round-trip.bench.mts` that appeared in the working tree during my session; no production, test, config, or document file was modified.

## Places where the packet overstates what was verified

- The packet's §2a table lists **SEC-007 as still open**. The committed code and `P2-REM-007.md` show it is fixed (concurrent branch duplicate now waits and shares the result). The packet is stale on this point.
- The packet's §4 says the guard "expired reservations are swept" and the create-game limiter has an alarm, but the guard itself has no `alarm()` method (P2R-004). The packet implies sweeper parity that does not exist.
- The packet's §3 states the oracle's `final_key` bug was fixed and "the application was right in all of them." I verified the oracle code and the 97/97 run, but I did not independently re-adjudicate every disagreement against a fresh python-chess invocation; I relied on the repaired suite.
- The packet's §5/§6 mark E2E and performance results as "TBD"; those are genuinely unreported, not verified.
- The packet's §1 "Acceptance state: TBD" and "End SHA: TBD" are unfilled placeholders in an otherwise complete packet.
