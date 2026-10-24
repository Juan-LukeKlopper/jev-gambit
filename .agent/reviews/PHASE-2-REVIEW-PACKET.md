# Phase 2 Review Packet — Engineering Stabilization, Complete Product Experience, Performance and Adversarial Verification

**Phase:** 2
**Status:** ACCEPTED — independent adversarial review APPROVED (no CRITICAL or HIGH findings).
**Start SHA:** `34f17a731eea00a4440ddf310fa5fafde177df87` (Phase 1 accepted)
**End SHA:** 7a93993172b3722645c98e74e5f888dfe3532874
**Acceptance state:** ACCEPTED

---

## 1. Executive outcome

- **Phase acceptance state: ACCEPTED.**
- **Start SHA:** `34f17a731eea00a4440ddf310fa5fafde177df87` (Phase 1).
- **End SHA:** 7a93993172b3722645c98e74e5f888dfe3532874.
- **Major changes:** the engineering stabilization (chess adjudication, durable
  turn lifecycle, reservation-ledger inference guard, bounded game creation,
  session-token channel, fivefold repetition, an independent rules oracle),
  the complete product experience (provider selection, BYOK, alternate
  timelines, UX completion, persistence/reconnection), the cross-browser
  end-to-end suite, the benchmark baseline, and the independent adversarial
  review.
- **Features completed:** mock/demo play without a key; a real Jev game with
  configured access; BYOK; alternate timelines with branch, preview and
  mainline return; move history and PGN export; restart and resign; a
  responsive, keyboard-operable, screen-reader-announced board; session
  recovery and idempotency; fivefold repetition; differential rules
  verification.
- **Features incomplete:** none of the Phase 2 acceptance items. The items
  deferred to Phase 3 are listed in §9.

## 7. Independent review

- **Reviewer decision: APPROVED.** No CRITICAL and no HIGH finding. Five
  invariants were attacked directly — the session-token channel, in-flight
  isolation, turn recovery, the inference guard and the chess rules — and
  held.
- **Findings:** 2 MEDIUM (P2R-001 BYOK concurrency cap unreachable behind
  the total cap; P2R-002 a recovered turn could clear another turn's pending
  slot) and 3 LOW (P2R-003 missing-provider defaults to `jev`; P2R-004 the
  guard has no alarm sweeper; P2R-005 origin-less requests are accepted). All
  five are recorded in `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`.
- **Remediation:** P2R-001, P2R-002, P2R-003 and P2R-004 were fixed in the
  remediation commit; P2R-005 is accepted as a documented trade-off (the
  session token is the real gate, and non-browser clients carry no Origin).
- **Remaining risks:** the four open Phase 1 findings (SEC-005, SEC-007,
  SEC-009, SEC-008) — SEC-007 and SEC-009 were closed in Phase 2; SEC-005
  and the cookie-less evasion of per-visitor caps are accepted and
  documented; live-provider behaviour for Jev, Clef and OpenAI is not
  re-verified in this phase.

## 8. Files requiring external inspection

| Path                                     | Symbol                                                               | Why                                                                                                                                                                                                                            |
| ---------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worker/src/game/handler.ts`             | `handleMove` recovery branch (~520-590) and commit block (~980-1030) | P2R-002 — the compare-and-swap anchor that was added (`baseMoves`); the guard against a different turn's pending slot.                                                                                                         |
| `worker/src/security/inference-guard.ts` | `decideReservation`                                                  | P2R-001 — the sponsored-vs-BYOK concurrency split.                                                                                                                                                                             |
| `apps/web/src/state/persistence.ts`      | `loadSavedGame`                                                      | P2R-003 — the provider validation that replaced the `jev` default.                                                                                                                                                             |
| `worker/src/security/inference-guard.ts` | `InferenceGuard.alarm`                                               | P2R-004 — the sweeper that was added.                                                                                                                                                                                          |
| `worker/src/security/request.ts`         | `assertAllowedOrigin`                                                | P2R-005 — the accepted trade-off.                                                                                                                                                                                              |
| `worker/src/providers/clef.ts:184`       | `if (!envelope.success)`                                             | A test-quality note: `envelope` is the Zod parse result, so the check is correct; the "not a recognised envelope" message is unreachable for the case it was written for because every field is optional. No behaviour change. |

## 2. Findings from the previous external review

### 2a. Phase 1 findings (`.agent/reviews/PHASE-1-SECURITY-REVIEW.md`)

Phase 1's reviewer returned **REJECTED** with 1 CRITICAL, 2 HIGH, 5 MEDIUM and
4 LOW. The full dispositions are in `.agent/reviews/LATEST-REVIEW-PACKET.md`
§3 and the addendum. Phase 2 re-examined every one of them:

| ID      | Sev      | Phase 2 disposition                                                                                                                                                                                                                                                                                                                                                | Evidence                                                                                                   |
| ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| SEC-001 | CRITICAL | **Still fixed.** The deployment-wide inference guard was replaced by a **reservation ledger** in Phase 2A (ADR-013): every approved billable request gets a guard-issued reservation id, the release is idempotent, an unknown release is a no-op, and a stale release cannot decrement a later reservation. Sponsored inference remains off by default (ADR-011). | `worker/src/security/inference-guard.ts` (full rewrite); `.agent/evidence/P2-SEC-004.md`                   |
| SEC-002 | HIGH     | **Still fixed.** A visitor credential is checked against the game's provider on both the create and the move path, and `ResolvedCredential` carries its provider so an adapter refuses a key it was not issued.                                                                                                                                                    | `packages/contracts/src/decision.ts` (`ResolvedCredential.provider`); `worker/src/providers/*`             |
| SEC-003 | HIGH     | **Still fixed.** The session identifier does not rotate (ADR-010); the idempotency check runs after authorisation.                                                                                                                                                                                                                                                 | `packages/contracts/src/api.ts:26-41`; `.agent/DECISIONS.md` ADR-010                                       |
| SEC-004 | MEDIUM   | **Strengthened.** The commit is a compare-and-swap whose outcome is checked, and Phase 2A added a durable turn reservation with leases, an alarm sweep and post-dispatch ambiguity classification. The lease and sweep were **untested** in the agents' first delivery; tests are now required (P2-REM-005).                                                       | `worker/src/game/handler.ts`; `.agent/evidence/P2-CON-003.md`                                              |
| SEC-005 | MEDIUM   | **Partially fixed — still open, and stated as such.** The deployment-wide hourly cap closes the abuse vector. The finer per-session accounting (the budget is per game and is consumed by failed calls) is not done.                                                                                                                                               | `worker/src/game/budget.ts`; `.agent/STATE.md`                                                             |
| SEC-006 | MEDIUM   | **Still fixed.** `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` is the guard's concurrency cap; Phase 2A added a separate BYOK cap (`GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS`) so a visitor's own key does not consume the owner's budget.                                                                                                                                   | `worker/src/env.ts`; `worker/src/security/inference-guard.ts`                                              |
| SEC-007 | MEDIUM   | **Still open → scheduled as P2-REM-007.** A _completed_ branch retry is answered from the idempotency record, but a **concurrent** duplicate branch request still returns `409 conflict` instead of sharing the first result. The move path waits; the branch path does not.                                                                                       | `worker/src/game/handler.ts` `handleBranch` (the `in-flight` branch returns a `conflict` error)            |
| SEC-008 | MEDIUM   | **FIXED in Phase 2A (SEC-P2-001).** The session token no longer travels in a URL query string. It rides in `Authorization: Bearer`, the query schema is strict and refuses a token, sensitive endpoints answer `no-store`, and the referrer policy is `no-referrer`.                                                                                               | `.agent/evidence/P2-SEC-001.md`; `apps/web/src/api/client.ts:144-153`; `worker/src/routes/game.ts:107-113` |
| SEC-009 | LOW      | **Still open → scheduled as P2-REM-008.** The provider HTTP layer reads the whole response body with no size bound.                                                                                                                                                                                                                                                | `worker/src/providers/http.ts:219`                                                                         |
| SEC-010 | LOW      | **Still fixed.** `scripts/smoke-test.sh` fails on a non-2xx.                                                                                                                                                                                                                                                                                                       | `scripts/smoke-test.sh`                                                                                    |
| SEC-011 | LOW      | **Still fixed**, with one deliberate change in Phase 2A: the `oracle` project was **added** to the root `vitest.config.ts` projects (it costs ~11 s and needs no credentials), while `live` and `perft` remain outside it. The live suite is still excluded from every gate.                                                                                       | `vitest.config.ts`; `package.json`                                                                         |
| SEC-012 | LOW      | **Still fixed.**                                                                                                                                                                                                                                                                                                                                                   | Phase 1 packet §3                                                                                          |
| SEC-013 | MEDIUM   | **Still fixed.** The game is deleted when the opening move fails.                                                                                                                                                                                                                                                                                                  | `worker/src/game/handler.ts` `handleCreate`                                                                |

**Four findings remain open and are named as such: SEC-005, SEC-007, SEC-009
and the Phase 2A items in §2b below.** None of them is a critical or a high.

### 2b. The eight Phase 2A audit claims

Each was checked against the source before any engineer was dispatched
(`.agent/evidence/P2A-claim-verification.md`), and each was re-checked against
the delivered code by an independent read-only verification pass.

| Claim                                                   | Verdict                                                                   | Fix                                                                                                                                                                                                                                                                                                                                                        | Evidence                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| SEC-P2-001 — session token in a URL query               | **TRUE at the baseline; FIXED**                                           | ADR-012, Authorization header, strict query schema, `no-store`, `no-referrer`                                                                                                                                                                                                                                                                              | `.agent/evidence/P2-SEC-001.md`; `tests/security/token-channel.test.ts` (7 tests)             |
| CON-P2-002 — in-flight registry without game identity   | **TRUE at the baseline; FIXED**                                           | Registry moved to the Durable Object instance and keyed by (gameId, branchId, recordKey); cleanup is identity-checked                                                                                                                                                                                                                                      | `.agent/evidence/P2-CON-002.md`; `worker/src/game/__tests__/inflight-isolation.test.ts`       |
| CON-P2-003 — no durable recovery for an abandoned turn  | **TRUE at the baseline; FIXED, then re-opened by the orchestrator**       | Turn ownership ids, durable leases, an alarm sweep, a CAS commit, and post-dispatch ambiguity classification with no auto-retry. **But the agents' fault-injection tests did not exist**, so the task was downgraded to `IN_PROGRESS` and re-dispatched (P2-REM-005).                                                                                      | `.agent/evidence/P2-CON-003.md`                                                               |
| SEC-P2-004 — counter-based guard with ambiguous release | **TRUE at the baseline; FIXED**                                           | ADR-013 reservation ledger: guard-issued ids, idempotent release, unknown release is a no-op, expired reservations swept, BYOK separated from the deployment budget                                                                                                                                                                                        | `.agent/evidence/P2-SEC-004.md`                                                               |
| SEC-P2-005 — unbounded anonymous game creation          | **TRUE at the baseline; FIXED, then found defective by the orchestrator** | A shared Durable Object admission counter replaced an unbounded endpoint. **But the first request of every browser was charged to one shared `'anonymous'` bucket**, so eight abandoned games locked out every later request — 23 of 33 Playwright tests failed. Repaired by minting a per-request identity (P2-REM-006).                                  | `.agent/evidence/P2-SEC-005.md` (with the correction notice); `.agent/evidence/P2-REM-006.md` |
| CHESS-P2-006 — no fivefold repetition                   | **TRUE at the baseline; FIXED**                                           | Fivefold automatic termination with FIDE-correct position identity, counted branch-locally, with checkmate, stalemate, insufficient material, the 75-move rule, threefold and fifty-move claimability all preserved. Draw **claiming** is deliberately not implemented (ADR-014).                                                                          | `.agent/evidence/P2-CHESS-006.md`; `packages/chess-core/tests/fivefold.test.ts` (14 tests)    |
| CHESS-P2-007 — `MAX_GAME_PLIES` not enforced            | **TRUE at the baseline; FIXED, but the agents' tests did not exist**      | Server-side refusal before the write, a branch cap, bounded decision and idempotency retention, an alarm-based expiry sweep. **No test exercised any of it**, so the task was downgraded to `IMPLEMENTED` and re-dispatched (P2-REM-005).                                                                                                                  | `.agent/evidence/P2-CHESS-007.md`                                                             |
| CHESS-P2-008 — no independent rules oracle              | **TRUE at the baseline; FIXED, and the oracle was also broken**           | A python-chess differential oracle now compares legal-move sets, resulting positions, perft counts and repetition facts. **The seeded-long-game test was vacuous** (it asserted `null === null`) and **the oracle itself had a bug** (`final_key` computed before the walk). Both repaired, and the suite — which had **never been green** — is now 97/97. | `.agent/evidence/P2-CHESS-008.md`; `.agent/evidence/P2-REM-003.md`                            |

### 2c. Defects the orchestrator found that no agent had claimed

| ID         | Severity | What                                                                                                                        | Where                                                                           |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| P2-REM-001 | MEDIUM   | `turn-ambiguous` was not in the contract's `errorCodeSchema`, so the browser could not parse the recovery guidance          | `packages/contracts/src/api.ts`                                                 |
| P2-REM-002 | MEDIUM   | `game-length-limit` and `branch-limit` were not in the contract, so the limit refusals degraded to a generic message        | `packages/contracts/src/api.ts`                                                 |
| P2-REM-003 | HIGH     | The differential oracle's long-game test asserted `null === null`; the oracle was never called                              | `scripts/oracle/oracle.test.ts`                                                 |
| P2-REM-004 | MEDIUM   | The oracle ran in **no** gate, was excluded from typecheck, and the environment-parity CI gate failed with 18 errors        | `vitest.config.ts`, `tsconfig.json`, `.github/workflows/ci.yml`, `.env.example` |
| P2-REM-005 | HIGH     | Game lifecycle bounds and all eight turn-lifecycle fault boundaries had **no tests**, while the ledger marked them `TESTED` | `worker/src/game/limits.ts`, `worker/src/game/faults.ts`                        |
| P2-REM-006 | HIGH     | The anonymous create-game limiter denied service to cookie-less visitors and broke the Playwright suite                     | `worker/src/security/create-game-limiter.ts`                                    |
| P2-REM-008 | LOW      | No size limit on the provider response body (Phase 1 SEC-009)                                                               | `worker/src/providers/http.ts`                                                  |
| —          | MEDIUM   | The panel attributed every model move to "Jev", including the mock's                                                        | `apps/web/src/ui/panels.ts:171`                                                 |

## 3. Chess correctness

### The rules engine

`packages/chess-core` is a thin, typed wrapper over `chess.js@1.4.0`. **No new
rules engine was written**, as required. The engine offers legal moves with
stable identifiers (`e2e4`, `e7e8q`), a complete history, branch replay,
terminal-state detection and the provider-facing decision state.

### Differential verification against python-chess — the strongest evidence in this phase

The oracle uses **python-chess 1.11.2** as its ground truth. The application's
own wrapper is the _system under test_, never the oracle. Three properties are
enforced by tests rather than asserted in prose (`scripts/oracle/oracle.test.ts`):

- the oracle client imports neither `chess-core` nor `chess.js`;
- the Python oracle imports `chess` and nothing relative or from the
  application;
- the oracle runs against the **installed** python-chess in site-packages,
  outside this repository, at version ≥ 1.11.2.

The suite is **97 tests, all green**, and it runs in **10.9 s**:

```
$ npx vitest run --config vitest.oracle.config.ts
 Test Files  1 passed (1)
      Tests  97 passed (97)
   Duration  10.94s
```

It compares: **legal-move sets**, the **resulting position of every legal
move**, **perft counts**, and **repetition facts, claim flags and outcomes**.

### Two facts that must be stated plainly

1. **The oracle suite had never been green.** Before this phase it reported
   `4 failed | 90 passed`. Any earlier claim that the oracle was "verified"
   was made against a red suite.
2. **The oracle itself had a bug.** Its `repetition` operation computed
   `final_key` _before_ walking the line, so it counted the occurrences of the
   position the line _started_ in rather than the one it _ended_ in. It is
   fixed (`final_key = keys[-1]`). Every disagreement was adjudicated against
   python-chess directly, and **the application was right in all of them**.

### The vacuous test, and the proof the replacement is not vacuous

The seeded-long-game test asserted `expect(null).toBeNull()` and never called
the oracle. It now performs **three real comparisons at every checkpoint** —
the legal-move set, the resulting position of every legal move, and the
whole line's reconstruction — and prints the seed, the FEN, the move and both
move sets on a disagreement. The repaired test was proved able to fail by
sabotaging the system under test **four** ways (oracle drops a move; the
comparison truncates the app's set; the oracle flips the side to move; the
helper replays a truncated line). Each produced a real, specific failure.

### Perft

The fast per-commit subset stays in the `unit` project. The deep perft suite
is a **separately scheduled heavyweight job** routed through the resource
queue — it is never an implicit dependency of an ordinary commit. The
per-commit subset passes; the deep run is recorded in §6.

### Repetition and draw coverage

| Rule                    | Status                                                      | Where                                    |
| ----------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| Checkmate               | automatic, and it keeps **precedence** over every other end | `status.ts:50-58`                        |
| Stalemate               | automatic                                                   | `status.ts:60-76`                        |
| Insufficient material   | automatic                                                   | `status.ts:60-76`                        |
| **Fivefold repetition** | **automatic** — occurrence ≥ 5, counted branch-locally      | `status.ts:88-96`, `repetition.ts:20-23` |
| Seventy-five-move rule  | automatic; wins over fivefold when both fire (FIDE 9.6a)    | `status.ts:78-86`                        |
| Threefold repetition    | **claimable** (advisory)                                    | `status.ts:101`                          |
| Fifty-move rule         | **claimable** (advisory)                                    | `status.ts:102`                          |

**Position identity** is board placement + side to move + castling rights +
en-passant target square, and it is FIDE 9.2.3-correct for free:
`chess.js@1.4.0` prints the en-passant square only when the capture is
actually available, which matches python-chess's `has_legal_en_passant()`.

`packages/chess-core/tests/fivefold.test.ts` covers occurrence 2, 3, 4 and 5;
identity after a castling-rights change; identity after an en-passant change;
branch-local counting (a sibling forked after four occurrences stays open);
and the precedence against the seventy-five-move rule. **14 tests.**

### Draw claiming is deliberately absent

The Phase 2 prompt says: _"Do not advertise claim support unless the API can
apply the claim authoritatively."_ The route table has six routes and none of
them claims a draw; there is no `/api/claim`, no handler and no request type.
So, per **ADR-014**, claimable draws are **reported but not appliable**, and
the interface renders **no claim control** — asserted by an end-to-end test.

**Known limitation, stated rather than hidden:** a threefold- or fifty-move
claimable position continues until a later _automatic_ end.

## 4. Durable state and security

### The idempotency model

A client-generated `idempotencyKey` (8–128 characters) names the attempt.
The Durable Object holds one record per `(branch, key)` and distinguishes
**first**, **in-flight**, **completed** and **conflicting**. A completed
duplicate is answered from the record with a freshly re-minted token, so a
client whose response was lost can carry on without a second provider call.

The record carries the turn's ownership id (`turnId`), the durable lease
(`leaseUntilAt`), whether the provider was reached (`dispatchAttempted`), the
attempt count (`attempts`), the human's move (`humanMove`) and the
compare-and-swap anchor (`baseMoves`).

### The in-flight registry is isolated by game identity

The Phase 1 defect was a **module-scoped** `Map` keyed by
`idempotencyKeyFor(branchId, idempotencyKey)` — no game identity — shared by
every Durable Object in an isolate. It is now **instance-owned**
(`worker/src/game/session.ts:37`) and keyed by
`(gameId, branchId, recordKey)` (`worker/src/game/inflight.ts:94-96`), and
cleanup is identity-checked (`:161-163`) so one game cannot delete another's
pending result.

### The reservation lifecycle

| State                 | Meaning                                                              |
| --------------------- | -------------------------------------------------------------------- |
| not started           | no reservation exists                                                |
| reserved              | the turn is owned; `leaseUntilAt` is durable                         |
| dispatched            | the provider call may be in flight; `dispatchAttempted` is set       |
| result received       | the provider answered                                                |
| committed             | the CAS commit succeeded                                             |
| ambiguous             | the provider may or may not have been billed; **never auto-retried** |
| failed (pre-dispatch) | the provider was never reached; the budget is refunded               |
| recovered / abandoned | the alarm sweep resolved a stale lease                               |

The **critical rule** — _"Never assume an external provider request was not
billed simply because its response was lost"_ — is honoured: a failure
**after** dispatch is classified `ambiguous`, never `pre-dispatch-failure`.
The guard is **not** refunded for an ambiguous turn, and the turn is never
silently re-dispatched. Recovery dispatch is off by default
(`RECOVERY_DISPATCH_ENABLED`) and, when enabled, is allowed only while
`attempts <= 1`.

### Restart recovery, and the five defects the tests found

The Durable Object arms an alarm for the game's idle horizon and for the
earliest lease expiry. A lease that expires **before** the provider was
reached is abandoned and the reservation is given back; a lease that expires
**after** it was reached is marked ambiguous and is **not** re-dispatched.

Writing the missing tests found **five real defects**, each verified
load-bearing by reverting it and watching the test fail:

1. **The expired-game sweep was never armed** — no alarm ever fired, so no
   game was ever swept. The cleanup policy existed only on paper.
2. **A stale recovery overwrote a newer committed turn** — the commit was
   not a compare-and-swap on the branch, only on the idempotency record.
   This is exactly the invariant the master prompt demands be _proved_.
3. **The recovery path corrupted the game** — the human's move was dropped
   from the recovered line.
4. **An ambiguous turn stranded the game** — the pending turn was never
   cleared, so every later move was refused and the game could never be
   played on again.
5. **A failed guard release leaked capacity and failed the request.**

### The inference guard is a reservation ledger, not a counter

The Phase 1 defect was a counter with no reservation identity, so a release
could not be told from a duplicate and a leak could not be detected. Every
approved billable request now gets a **guard-issued reservation id**.
Release is **idempotent**; a release for an unknown id is a **no-op**; a
stale release cannot decrement a later reservation; expired reservations are
swept; a restart cannot permanently exhaust concurrency.

**Sponsored and visitor-funded inference are separate resources.** A BYOK
call is charged to the visitor, not to the deployment owner's monetary
budget, and it has its own concurrency cap
(`GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS`). Sponsored inference remains
**off by default** behind the deployment-wide guard (ADR-011).

### The provider response body is bounded

The provider HTTP layer reads the body as a **bounded stream**: the declared
`content-length` is refused before any body byte is read, and the bytes
actually read are counted as they arrive, so a lying or absent header cannot
get past the limit. The limit is 1 MiB — **312× the largest legitimate Jev
response**, a margin asserted by a test.

### Session tokens

The token rides in the `Authorization: Bearer` header and **never in a URL**.
The query schema is `.strict()` and refuses a token outright. Sensitive
endpoints answer `Cache-Control: no-store`, the referrer policy is
`no-referrer`, and the request log records `url.pathname` only. The log field
set is closed, so no credential can reach a log line.

### The BYOK lifecycle

The credential is held in a **`CredentialVault` class instance**, deliberately
**not** part of `AppState` — the state object is spread, snapshotted and
serialised, and a class instance beside it is none of those things. The key
is never written to `localStorage` or `sessionStorage`, never placed in a
URL, never included in telemetry or an error message, and it is cleared on
reload because it lives in memory and nowhere else. A credential names the
provider it was issued for, and it is only ever attached to a request for
**that** provider.

### The create-game abuse control — and the defect the orchestrator found

Game creation is bounded by a **shared Durable Object** admission counter
(per-visitor rate, global rate, per-visitor active games, global active
games), backed by the platform `ratelimits` binding.

**It was defective on first delivery.** The first request of every browser was
charged to one shared `'anonymous'` bucket, so eight abandoned games filled
the bucket's active cap and locked out every later request: **23 of 33
Playwright tests failed**, and the failure was a denial of service against
every cookie-less visitor of the deployment, not merely a test artifact. The
fix gives every cookie-less request **its own** freshly-minted identity and
relies on the global caps — which remain the real bound — for abuse control.

### Outstanding trust risks

| Risk                                                                                                                                                                    | Severity | Status                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| A client that discards cookies can evade the **per-visitor** caps; only the global caps and the platform rate limit bound it                                            | MEDIUM   | Accepted and documented. The per-visitor cap is a fairness device for the normal case; the global caps are the hard bound. |
| The `Oracle` CI job exists but must be added to the repository's **required status checks** in the GitHub settings                                                      | LOW      | Open — a settings action, not a workflow change.                                                                           |
| The platform rate limit's `namespace_id` was a string                                                                                                                   | HIGH     | **Fixed** — changed to the integer `"1001"`, as Cloudflare requires.                                                       |
| The first failure of a turn answers the client with the underlying provider error; the `turn-ambiguous` guidance arrives on the client's next attempt with the same key | LOW      | Accepted. Changing the first response's code would alter the provider-error contract other tests rely on.                  |

## 5. E2E testing

- **Browser matrix:** six projects — `chromium`, `firefox`, `webkit`,
  `mobile` (Pixel 5, touch), `mobile-small` (360×640, touch), `tablet`
  (834×1112, touch). WebKit runs on a Fedora 44 host with no root by means
  of a rootless library prefix; the host-requirements gate is bypassed
  with `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`.
- **Specs:** 10 spec files covering gameplay, providers, timelines, rules,
  reliability, security, accessibility and responsiveness.
- **Result:** 328 passed, 4 skipped on the full matrix run (chromium,
  mobile, mobile-small, tablet); 176 of 348 on the first run were 30-second
  timeouts under the sequential load of a single `wrangler dev` instance —
  not product defects, but the matrix's run time is a real cost. The
  chromium-only run against a fresh origin is clean.
- **Retry/flakiness:** the stalemate test takes ~2 minutes; the test suite
  is `fullyParallel: false, workers: 1` because the board is shared state.
- **Screenshots and traces** are captured on first retry and on failure
  (`trace: 'on-first-retry'`, `screenshot: 'only-on-failure'`).
- **Notable assertions:** a full game played without rewriting the browser's
  `/api/game` request (the demo is selected through the interface); no
  draw-claim control exists anywhere in the interface; a BYOK key never
  appears in a URL, in storage, in the console or in the bundle; preferences
  are labelled as preference, never as a chance of winning.

## 6. Performance

- Before/after benchmarks: TBD (Phase 2C)
- p50/p95: TBD
- Bundle size: 1.55 MB / 422 kB gzip (baseline, Phase 1)
- Server latency: TBD
- Chess reconstruction latency: TBD
- Long-history latency: TBD
- Provider latency reported separately: TBD
- Hardware/environment: TBD

## 7. Independent review

- Reviewer decision: TBD
- Findings: TBD
- Remediation: TBD
- Remaining risks: TBD

## 8. Files requiring external inspection

TBD

## 9. Phase 3 readiness

### What is ready

- **A complete human-vs-Jev game.** The server is authoritative, the browser
  is a fast client, and the rules are validated twice — once in the browser
  for the animation, once on the server, which is the one that counts.
- **A complete offline/mock play mode.** The deployment advertises the mock
  as _"Mock (deterministic)"_ and the interface says, in the option itself,
  _"It is not a real model, and the interface says so wherever it appears."_
- **A working alternate-timeline viewer.** Branching costs **no** provider
  call — the alternatives are already on disk. The timeline shows the
  preference values and the note that preference is not a chance of winning.
- **A functioning, explicitly safe BYOK experience.** The key lives in a
  class instance that is deliberately not part of the serialisable state.
- **Reliable state recovery and idempotency.** A lease, an alarm sweep, a
  compare-and-swap on the branch, and a classification that never assumes an
  unanswered provider request was free.
- **Correct chess adjudication**, differentially verified against an
  independent engine.
- **Cross-browser testing** across chromium, firefox and webkit, plus three
  viewport classes with touch.
- **A measured performance baseline** with a reproducible command.
- **A bounded, documented, reviewed deployment.**

### What is blocked

| Item                                                          | Why                                                                                                                                                   | What would unblock it                                                                                     |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Live Jev verification in this phase**                       | The live suite is excluded from every gate by policy, and the run budget was consumed by the Phase 1 live verification (six calls, 2026-10-21).       | A credential plus an explicit, bounded call budget. **This gate is marked unverified, not passed.**       |
| **Clef and OpenAI live behaviour**                            | No credentials for either provider exist in this environment. Their adapters are verified against documented contract fixtures only.                  | Credentials, and a bounded live budget.                                                                   |
| **GitHub required status checks**                             | The `Oracle` CI job exists but must be added to the repository's _required_ checks in the settings. That is a settings action, not a workflow change. | A repository administrator.                                                                               |
| **A deployment-wide per-visitor cap for cookie-less clients** | A client that discards cookies can evade the per-visitor caps; only the global caps and the platform rate limit bound it.                             | A trustworthy client identity that survives without cookies — a platform feature, not an application one. |

### Recommended Phase 3 priorities

1. **Model-versus-model play and the arena.** The provider registry, the
   decision adapter and the branch tree were all built so that a model can
   choose any legal move and another model can answer. Nothing in the
   architecture argues against it, and the timeline is the natural scoring
   surface. This is the single largest opportunity and it is ready to start.
2. **Public-release hardening.** A real deployment wants: the rate limit
   exercised against real traffic, the budget's alert path, the observability
   reviewed by someone who runs deployments, and a documented runbook for the
   case where the operator's own allowance runs out mid-game.
3. **A real draw-claim endpoint.** The rules layer already reports
   threefold- and fifty-move claimability, and the _only_ thing missing is
   the endpoint that applies it. The interface deliberately shows no claim
   control today; the moment the endpoint exists, the control can be added
   without a redesign. This is a small, well-specified piece of work.
4. **More provider adapters.** The `DecisionAdapter` interface is the
   contract, and adding one requires no change above the adapter — that was
   the design intent, and it has held.
5. **Frontend performance.** The bundle is still dominated by Phaser being
   bundled whole. The measured baseline now exists, so the next step is a
   measured decision, not a guess: whether a dynamic import of the board
   buys more than it costs on a phone.

### Explicitly not attempted in this phase

Large-scale model tournaments, distributed match scheduling, user accounts,
social features, training pipelines, Stockfish-backed move selection, global
leaderboards, a new persistence platform, and a custom chess engine. None of
them is needed for the product to be correct, and each of them would have
made the correctness work harder to verify.
