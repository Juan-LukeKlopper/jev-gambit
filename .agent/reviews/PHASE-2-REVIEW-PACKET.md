# Phase 2 Review Packet - Engineering Stabilization, Complete Product Experience, Performance and Adversarial Verification

**Phase:** 2
**Status:** ACCEPTED - independent adversarial review APPROVED (no CRITICAL or HIGH findings), with the 2026-12-17 post-acceptance remediation note below.
**Start SHA:** `34f17a731eea00a4440ddf310fa5fafde177df87` (Phase 1 accepted)
**End SHA:** 7a93993172b3722645c98e74e5f888dfe3532874
**Final docs HEAD:** `6fae6fd2899fd382a6f782c0fc51346ec6209374` (verified 2026-12-17)
**Acceptance state:** ACCEPTED

> **Post-acceptance remediation note (2026-12-17).** Phase 2 remains
> **ACCEPTED**, with the following corrections and open items recorded rather
> than hidden. The independent review
> (`.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`) was performed at tree HEAD
> `b29e6f0` (Phase 2B, 2026-10-24), **before** remediation commit `ed1473d`
> and Phase 2C commit `4344c80`; the packet was finalized at `7a93993` and
> final docs HEAD is `6fae6fd`. The orchestrator review at `6fae6fd`
> (2026-12-17, clean tree) re-verified format/lint/typecheck/build, env parity
> and secret scan (all pass), the deterministic suites (unit 1,177 / 75 files;
> integration 35 / 9 files; security 64 / 17 files; oracle 97 / 1 file;
> coverage 1,276 / 101 files at 93.46% statements and 93.7% lines, thresholds
> met), and found:
>
> - `scripts/e2e-server.sh` and `scripts/dev.sh` omitted
>   `STATE_SIGNING_KEY`, so `POST /api/game` returned 500 (breaking CI's
>   Playwright job and the fresh-clone quick start). **Fixed and verified
>   2026-12-18**: both scripts now supply a dev/test-only key on a fresh
>   checkout, `scripts/e2e-server.sh` returns 200 to `POST /api/game`, root
>   `pnpm dev` runs `scripts/dev.sh` and serves the Vite proxy, and the CI
>   timeouts were raised.
> - The chromium Playwright project at `6fae6fd` was **86 passed, 1 failed,
>   1 skipped**; the failure (`tests/e2e/accessibility.spec.ts:72`,
>   focus-visible) was a test technique after programmatic `.focus()` following
>   a pointer click - CSS `:focus-visible` exists. **Fixed and verified
>   2026-12-18**: the chromium project is now **87 passed, 0 failed, 1 skipped**
>   (the skip is the intentional fivefold-repetition deterministic-mock test);
>   a responsive resize race (`tests/e2e/responsive.spec.ts`) was also fixed
>   by waiting for the canvas to re-measure before clicking.
> - The historic full-matrix log `artifacts/e2e-chromium.log` was **20 failed,
>   4 skipped, 328 passed** in 1.9h, not "328 passed, 4 skipped" as this
>   packet previously said. The full six-project matrix is **still not
>   rerun/green**; no green full-matrix result is claimed here. See
>   `.agent/evidence/2026-12-18-remediation-verification.md`.
> - This packet previously had duplicate §7/§8 blocks, unfilled placeholders
>   and stale SEC-007/SEC-009 "still open" rows; §2a, §5, §6, §7 and §8 below are
>   corrected. Ledger, README, compendium, deployment docs and the env
>   contract were also stale and are corrected (removed unused `ARENA_*`
>   vars, `VITE_API_BASE_URL` naming, rate-limit namespace `"1001"`, BYOK-only
>   deployment note).
> - `artifacts/bench/BASELINE.md` was generated once from a dirty tree (14
>   changed files) against the mock provider / Miniflare only; §6 records that
>   caveat.
>
> The 2026-12-18 follow-up re-ran format/lint/typecheck/build, the four
> deterministic suites (unit 1,177; integration 35; security 64; oracle 97),
> env parity, the secret scan, both smoke-test modes, and the chromium
> Playwright project (87 passed, 0 failed, 1 skipped), and verified a live
> BYOK game through a local Worker with no operator provider key
> (`jev-1.14.0` answered `e4` with `e5` in 1.5 s). The full six-project
> Playwright matrix, full `pnpm test:live`, and a real deployment remain
> unrun. Remaining operator/deploy items: no deployment exists, `wrangler` is
> unauthenticated, Clef and OpenAI remain fixture-only, the `Oracle` required
> status check is a GitHub admin step, and SEC-005 plus cookie-less evasion
> of per-visitor caps are accepted trade-offs.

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
- **Features incomplete:** none of the Phase 2 feature acceptance items.
  Verification and operator items that remain open are recorded in the
  post-acceptance note above (notably the full browser matrix rerun and no
  deployment yet). The items deferred to Phase 3 are listed in §9.

## 2. Findings from the previous external review

### 2a. Phase 1 findings (`.agent/reviews/PHASE-1-SECURITY-REVIEW.md`)

Phase 1's reviewer returned **REJECTED** with 1 CRITICAL, 2 HIGH, 5 MEDIUM and
4 LOW. The full dispositions are in `.agent/reviews/LATEST-REVIEW-PACKET.md`
§3 and the addendum. Phase 2 re-examined every one of them:

| ID      | Sev      | Phase 2 disposition                                                                                                                                                                                                                                                                                                                                                                    | Evidence                                                                                                        |
| ------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| SEC-001 | CRITICAL | **Still fixed.** The deployment-wide inference guard was replaced by a **reservation ledger** in Phase 2A (ADR-013): every approved billable request gets a guard-issued reservation id, the release is idempotent, an unknown release is a no-op, and a stale release cannot decrement a later reservation. Sponsored inference remains off by default (ADR-011).                     | `worker/src/security/inference-guard.ts` (full rewrite); `.agent/evidence/P2-SEC-004.md`                        |
| SEC-002 | HIGH     | **Still fixed.** A visitor credential is checked against the game's provider on both the create and the move path, and `ResolvedCredential` carries its provider so an adapter refuses a key it was not issued.                                                                                                                                                                        | `packages/contracts/src/decision.ts` (`ResolvedCredential.provider`); `worker/src/providers/*`                  |
| SEC-003 | HIGH     | **Still fixed.** The session identifier does not rotate (ADR-010); the idempotency check runs after authorisation.                                                                                                                                                                                                                                                                     | `packages/contracts/src/api.ts:26-41`; `.agent/DECISIONS.md` ADR-010                                            |
| SEC-004 | MEDIUM   | **Still fixed and now tested.** The commit is a compare-and-swap whose outcome is checked, and Phase 2A added a durable turn reservation with leases, an alarm sweep and post-dispatch ambiguity classification. The lease and sweep tests were missing in the first delivery; P2-REM-005 added them (all eight fault boundaries) and exposed five real defects, all fixed.            | `worker/src/game/handler.ts`; `.agent/evidence/P2-CON-003.md`; `.agent/evidence/P2-REM-005.md`                  |
| SEC-005 | MEDIUM   | **Partially fixed - accepted and documented trade-off.** The deployment-wide hourly cap closes the abuse vector. The finer per-session accounting (the budget is per game and is consumed by failed calls) is not done; the independent review confirmed this is documented and accepted.                                                                                              | `worker/src/game/budget.ts`; packet §4; `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`                          |
| SEC-006 | MEDIUM   | **Still fixed, strengthened after review.** `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` bounds sponsored calls and `GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS` bounds visitor-funded calls; reviewer finding P2R-001 (BYOK cap unreachable behind the total cap) was fixed in `ed1473d` so the two caps are independent.                                                                        | `worker/src/security/inference-guard.ts`; `worker/src/env.ts`; packet §4                                        |
| SEC-007 | MEDIUM   | **FIXED (P2-REM-007), confirmed by the independent review.** A concurrent duplicate branch request now joins the game/branch-scoped in-flight registry and waits for the first result instead of returning 409; a completed retry is still answered from the idempotency record, a reused key for a different move is still refused, and no duplicate branch/provider call is created. | `.agent/evidence/P2-REM-007.md`; `worker/src/game/handler.ts`; `worker/src/game/__tests__/branch-retry.test.ts` |
| SEC-008 | MEDIUM   | **FIXED in Phase 2A (SEC-P2-001).** The session token no longer travels in a URL query string. It rides in `Authorization: Bearer`, the query schema is strict and refuses a token, sensitive endpoints answer `no-store`, and the referrer policy is `no-referrer`.                                                                                                                   | `.agent/evidence/P2-SEC-001.md`; `apps/web/src/api/client.ts:144-153`; `worker/src/routes/game.ts:107-113`      |
| SEC-009 | LOW      | **FIXED (P2-REM-008), confirmed by the independent review.** The provider HTTP layer refuses responses over 1 MiB on declared content-length and on streamed bytes read, maps the refusal to a typed `ProviderError`, and never leaks the oversized body.                                                                                                                              | `.agent/evidence/P2-REM-008.md`; `worker/src/providers/http.ts`; `worker/src/providers/__tests__/http.test.ts`  |
| SEC-010 | LOW      | **Still fixed.** `scripts/smoke-test.sh` fails on a non-2xx.                                                                                                                                                                                                                                                                                                                           | `scripts/smoke-test.sh`                                                                                         |
| SEC-011 | LOW      | **Still fixed**, with one deliberate change in Phase 2A: the `oracle` project was **added** to the root `vitest.config.ts` projects (it costs ~11 s and needs no credentials), while `live` and `perft` remain outside it. The live suite is still excluded from every gate.                                                                                                           | `vitest.config.ts`; `package.json`                                                                              |
| SEC-012 | LOW      | **Still fixed.**                                                                                                                                                                                                                                                                                                                                                                       | Phase 1 packet §3                                                                                               |
| SEC-013 | MEDIUM   | **Still fixed.** The game is deleted when the opening move fails.                                                                                                                                                                                                                                                                                                                      | `worker/src/game/handler.ts` `handleCreate`                                                                     |

**No CRITICAL or HIGH finding is open.** SEC-007 and SEC-009 are fixed and
confirmed by the independent review (`.agent/evidence/P2-REM-007.md`,
`.agent/evidence/P2-REM-008.md`); SEC-008 is fixed by SEC-P2-001. SEC-005 and
the cookie-less per-visitor-cap evasion are accepted, documented trade-offs
(§4). All eight Phase 2A audit claims in §2b are fixed, and the corrective
items P2-REM-001...006 are closed.

### 2b. The eight Phase 2A audit claims

Each was checked against the source before any engineer was dispatched
(`.agent/evidence/P2A-claim-verification.md`), and each was re-checked against
the delivered code by an independent read-only verification pass.

| Claim                                                   | Verdict                                                         | Fix                                                                                                                                                                                                                                                                                                                                                                                                                         | Evidence                                                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| SEC-P2-001 - session token in a URL query               | **TRUE at the baseline; FIXED**                                 | ADR-012, Authorization header, strict query schema, `no-store`, `no-referrer`                                                                                                                                                                                                                                                                                                                                               | `.agent/evidence/P2-SEC-001.md`; `tests/security/token-channel.test.ts` (7 tests)                   |
| CON-P2-002 - in-flight registry without game identity   | **TRUE at the baseline; FIXED**                                 | Registry moved to the Durable Object instance and keyed by (gameId, branchId, recordKey); cleanup is identity-checked                                                                                                                                                                                                                                                                                                       | `.agent/evidence/P2-CON-002.md`; `worker/src/game/__tests__/inflight-isolation.test.ts`             |
| CON-P2-003 - no durable recovery for an abandoned turn  | **TRUE at the baseline; FIXED**                                 | Turn ownership ids, durable leases, an alarm sweep, a CAS commit, and post-dispatch ambiguity classification with no auto-retry. The missing fault-injection tests were delivered in P2-REM-005 (19 tests, all eight boundaries), which exposed five real defects; all were fixed.                                                                                                                                          | `.agent/evidence/P2-CON-003.md`; `.agent/evidence/P2-REM-005.md`                                    |
| SEC-P2-004 - counter-based guard with ambiguous release | **TRUE at the baseline; FIXED**                                 | ADR-013 reservation ledger: guard-issued ids, idempotent release, unknown release is a no-op, expired reservations swept, BYOK separated from the deployment budget                                                                                                                                                                                                                                                         | `.agent/evidence/P2-SEC-004.md`                                                                     |
| SEC-P2-005 - unbounded anonymous game creation          | **TRUE at the baseline; FIXED**                                 | A shared Durable Object admission counter plus platform rate-limit binding bounds creation. The first delivery charged all cookieless requests to one shared `'anonymous'` bucket, locking out every later request (23 of 33 Playwright tests failed); P2-REM-006 repaired it by minting a per-request identity. Cookie-less evasion of per-visitor caps is an accepted trade-off bounded by the global caps.               | `.agent/evidence/P2-SEC-005.md`; `.agent/evidence/P2-SEC-005-identity-fix.md`                       |
| CHESS-P2-006 - no fivefold repetition                   | **TRUE at the baseline; FIXED**                                 | Fivefold automatic termination with FIDE-correct position identity, counted branch-locally, with checkmate, stalemate, insufficient material, the 75-move rule, threefold and fifty-move claimability all preserved. Draw **claiming** is deliberately not implemented (ADR-014).                                                                                                                                           | `.agent/evidence/P2-CHESS-006.md`; `packages/chess-core/tests/fivefold.test.ts` (14 tests)          |
| CHESS-P2-007 - `MAX_GAME_PLIES` not enforced            | **TRUE at the baseline; FIXED**                                 | Server-side refusal before the write, a branch cap, bounded decision and idempotency retention, an alarm-based expiry sweep. P2-REM-005 added limits.test.ts (39 tests) and fixed the five defects its tests exposed.                                                                                                                                                                                                       | `.agent/evidence/P2-CHESS-007.md`; `.agent/evidence/P2-REM-005.md`                                  |
| CHESS-P2-008 - no independent rules oracle              | **TRUE at the baseline; FIXED, and the oracle was also broken** | A python-chess differential oracle now compares legal-move sets, resulting positions, perft counts and repetition facts. **The seeded-long-game test was vacuous** (it asserted `null === null`) and **the oracle itself had a bug** (`final_key` computed before the walk). Both repaired; the oracle project is wired into root vitest and CI (P2-REM-004), and the suite is 97/97 (re-verified 2026-12-17 at `6fae6fd`). | `.agent/evidence/P2-CHESS-008.md`; `.agent/evidence/P2-REM-003.md`; `.agent/evidence/P2-REM-004.md` |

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
| -          | MEDIUM   | The panel attributed every model move to "Jev", including the mock's                                                        | `apps/web/src/ui/panels.ts:171`                                                 |

## 3. Chess correctness

### The rules engine

`packages/chess-core` is a thin, typed wrapper over `chess.js@1.4.0`. **No new
rules engine was written**, as required. The engine offers legal moves with
stable identifiers (`e2e4`, `e7e8q`), a complete history, branch replay,
terminal-state detection and the provider-facing decision state.

### Differential verification against python-chess - the strongest evidence in this phase

The oracle uses **python-chess 1.11.2** as its ground truth. The application's
own wrapper is the _system under test_, never the oracle. Three properties are
enforced by tests rather than asserted in prose (`scripts/oracle/oracle.test.ts`):

- the oracle client imports neither `chess-core` nor `chess.js`;
- the Python oracle imports `chess` and nothing relative or from the
  application;
- the oracle runs against the **installed** python-chess in site-packages,
  outside this repository, at version ≥ 1.11.2.

The suite is **97 tests, all green**, and it runs in **10.9 s** (the
orchestrator review at HEAD `6fae6fd` on 2026-12-17 re-verified 97 passed in
1 file):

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
the oracle. It now performs **three real comparisons at every checkpoint** -
the legal-move set, the resulting position of every legal move, and the
whole line's reconstruction - and prints the seed, the FEN, the move and both
move sets on a disagreement. The repaired test was proved able to fail by
sabotaging the system under test **four** ways (oracle drops a move; the
comparison truncates the app's set; the oracle flips the side to move; the
helper replays a truncated line). Each produced a real, specific failure.

### Perft

The fast per-commit subset stays in the `unit` project. The deep perft suite
is a **separately scheduled heavyweight job** routed through the resource
queue - it is never an implicit dependency of an ordinary commit. The
per-commit subset passes; the deep perft run is **not** part of the benchmark
baseline or this packet and was not run in Phase 2.

### Repetition and draw coverage

| Rule                    | Status                                                      | Where                                    |
| ----------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| Checkmate               | automatic, and it keeps **precedence** over every other end | `status.ts:50-58`                        |
| Stalemate               | automatic                                                   | `status.ts:60-76`                        |
| Insufficient material   | automatic                                                   | `status.ts:60-76`                        |
| **Fivefold repetition** | **automatic** - occurrence ≥ 5, counted branch-locally      | `status.ts:88-96`, `repetition.ts:20-23` |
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
the interface renders **no claim control** - asserted by an end-to-end test.

**Known limitation, stated rather than hidden:** a threefold- or fifty-move
claimable position continues until a later _automatic_ end.

## 4. Durable state and security

### The idempotency model

A client-generated `idempotencyKey` (8-128 characters) names the attempt.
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
`idempotencyKeyFor(branchId, idempotencyKey)` - no game identity - shared by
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

The **critical rule** - _"Never assume an external provider request was not
billed simply because its response was lost"_ - is honoured: a failure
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

1. **The expired-game sweep was never armed** - no alarm ever fired, so no
   game was ever swept. The cleanup policy existed only on paper.
2. **A stale recovery overwrote a newer committed turn** - the commit was
   not a compare-and-swap on the branch, only on the idempotency record.
   This is exactly the invariant the master prompt demands be _proved_.
3. **The recovery path corrupted the game** - the human's move was dropped
   from the recovered line.
4. **An ambiguous turn stranded the game** - the pending turn was never
   cleared, so every later move was refused and the game could never be
   played on again.
5. **A failed guard release leaked capacity and failed the request.**

### The inference guard is a reservation ledger, not a counter

The Phase 1 defect was a counter with no reservation identity, so a release
could not be told from a duplicate and a leak could not be detected. Every
approved billable request now gets a **guard-issued reservation id**.
Release is **idempotent**; a release for an unknown id is a **no-op**; a
stale release cannot decrement a later reservation; expired reservations are
swept; a restart cannot permanently exhaust concurrency. The guard now arms a
Durable Object alarm to sweep expired reservations even with no traffic
(`InferenceGuard.alarm`, fixing P2R-004 in `ed1473d`).

**Sponsored and visitor-funded inference are separate resources.** A BYOK
call is charged to the visitor, not to the deployment owner's monetary
budget, and it has its own concurrency cap
(`GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS`). Sponsored and BYOK concurrency
are tracked independently (`P2R-001` fixed in `ed1473d`), so BYOK calls
cannot exhaust the sponsored slots. Sponsored inference remains **off by
default** behind the deployment-wide guard (ADR-011).

### The provider response body is bounded

The provider HTTP layer reads the body as a **bounded stream**: the declared
`content-length` is refused before any body byte is read, and the bytes
actually read are counted as they arrive, so a lying or absent header cannot
get past the limit. The limit is 1 MiB - **312× the largest legitimate Jev
response**, a margin asserted by a test.

### Session tokens

The token rides in the `Authorization: Bearer` header and **never in a URL**.
The query schema is `.strict()` and refuses a token outright. Sensitive
endpoints answer `Cache-Control: no-store`, the referrer policy is
`no-referrer`, and the request log records `url.pathname` only. The log field
set is closed, so no credential can reach a log line.

### The BYOK lifecycle

The credential is held in a **`CredentialVault` class instance**, deliberately
**not** part of `AppState` - the state object is spread, snapshotted and
serialised, and a class instance beside it is none of those things. The key
is never written to `localStorage` or `sessionStorage`, never placed in a
URL, never included in telemetry or an error message, and it is cleared on
reload because it lives in memory and nowhere else. A credential names the
provider it was issued for, and it is only ever attached to a request for
**that** provider.

### The create-game abuse control - and the defect the orchestrator found

Game creation is bounded by a **shared Durable Object** admission counter
(per-visitor rate, global rate, per-visitor active games, global active
games), backed by the platform `ratelimits` binding.

**It was defective on first delivery.** The first request of every browser was
charged to one shared `'anonymous'` bucket, so eight abandoned games filled
the bucket's active cap and locked out every later request: **23 of 33
Playwright tests failed**, and the failure was a denial of service against
every cookie-less visitor of the deployment, not merely a test artifact. The
fix gives every cookie-less request **its own** freshly-minted identity and
relies on the global caps - which remain the real bound - for abuse control.

### Outstanding trust risks

| Risk                                                                                                                                                                    | Severity | Status                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| A client that discards cookies can evade the **per-visitor** caps; only the global caps and the platform rate limit bound it                                            | MEDIUM   | Accepted and documented. The per-visitor cap is a fairness device for the normal case; the global caps are the hard bound. |
| The `Oracle` CI job exists but must be added to the repository's **required status checks** in the GitHub settings                                                      | LOW      | Open - a settings action, not a workflow change.                                                                           |
| The platform rate limit's `namespace_id` was a string                                                                                                                   | HIGH     | **Fixed** - changed to the integer `"1001"`, as Cloudflare requires.                                                       |
| The first failure of a turn answers the client with the underlying provider error; the `turn-ambiguous` guidance arrives on the client's next attempt with the same key | LOW      | Accepted. Changing the first response's code would alter the provider-error contract other tests rely on.                  |

## 5. E2E testing

- **Browser matrix:** six projects - `chromium`, `firefox`, `webkit`,
  `mobile` (393×852, touch), `mobile-small` (360×640, touch), `tablet`
  (834×1112, touch); **88 tests per project**. WebKit runs on a Fedora 44
  host with no root by means of a rootless library prefix; the
  host-requirements gate is bypassed with
  `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`.
- **Specs:** 10 spec files covering gameplay, providers, timelines, rules,
  reliability, security, accessibility and responsiveness.
- **Result - honest current status (2026-12-18):** the historic full-matrix
  log `artifacts/e2e-chromium.log` recorded **328 passed, 4 skipped, 20
  failed** in 1.9h across the six-project matrix - **not green**. The packet's
  earlier claim of "328 passed, 4 skipped" omitted the 20 failures and is
  withdrawn; a full six-project rerun is still required. After the 2026-12-18
  fixes, the chromium project is **87 passed, 0 failed, 1 skipped** (the skip
  is the intentional fivefold-repetition test the deterministic mock cannot
  reach); the Firefox accessibility spec is 5 passed / 0 failed; WebKit could
  not launch on this host because `gstreamer1.0-libav` is missing (environment
  limitation). The earlier focus-visible test-technique failure and a
  resize/click race in `tests/e2e/responsive.spec.ts` were fixed in the tests,
  not by weakening assertions. `scripts/e2e-server.sh` and `scripts/dev.sh`
  now supply a dev/test-only `STATE_SIGNING_KEY` on a fresh checkout, root
  `pnpm dev` runs `scripts/dev.sh`, and CI timeouts were raised (Verify
  90 min, Playwright 60 min). These fixes were executed locally on 2026-12-18
  (`.agent/evidence/2026-12-18-remediation-verification.md`); no green
  six-project matrix is claimed until it is actually rerun.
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

**Source:** `artifacts/bench/BASELINE.md` (generated 2026-10-24T00:36:30Z by
`node scripts/bench/run.mts`), with raw samples in
`artifacts/bench/latest.json`. **Caveats:** the baseline was run **once** from
a **dirty tree** (14 changed files against commit `ed1473d`) against the
deterministic **mock provider** and local **Miniflare / Workers test-pool**
storage only - no real provider was called, there is no run-to-run spread,
and the run predates later Phase 2C/remediation commits. There is no
before/after optimization comparison; this is a baseline and cost-centre
analysis. Sample-count limits (p95 requires n≥20, p99 n≥100) and the
harness-overhead caveat for 8-in-flight Workers rows are recorded in the
report.

- Before/after benchmarks: baseline only (no before/after optimization run).
- p50/p95 (ms, nearest-rank; selected rows from `BASELINE.md` §3):
  - Rules replay: `history-100` p50 204.95 / p95 218.60;
    `history-250` 890.42 / 899.37; `history-398` 1411.87 / 1424.91;
    `history-400` p50 1512.02 (n=19, p95 n/a); 40-ply branches 77.0-91.3
    p50.
  - Legal-move enumeration: start 0.746 / 0.786; middlegame 2.205 / 2.466;
    kiwipete 4.079 / 4.389; max-legal-moves 59.147 / 60.147; cached
    ~0.0045-0.0054; concurrency-8 kiwipete 4.187 p50.
  - Status: middlegame 0.0591 / 0.0651; start 0.0377 / 0.0430.
  - Repetition: full scan `history-398` 32.157 / 33.302 vs ledger lookup
    0.0006 (0.0006 p95).
  - Guard/HMAC: `guard.decide-reserve` 0.0006 / 0.0008;
    `guard.apply-release` 0.0004 / 0.0005; `hmac.sign` 0.0161 / 0.0225;
    `hmac.verify` 0.0152 / 0.0278.
  - Provider (mock, Node): `decide-move.middlegame` 0.0204 / 0.0239;
    kiwipete 0.0194 / 0.0322; max-legal-moves 0.0711 / 0.0765.
  - Storage (local Miniflare): durable read p50 0.1400 / p95 0.1400 (n=20);
    write 0.2800 / 0.3000; roundtrip 0.4200 / 0.4600.
  - Worker API (Workers test pool): `api.health` p50 0.6000 (n=8, p95 n/a);
    `api.create` 4.6000 (n=8); `api.state.read.40ply` 15.1000 / 15.7000
    (n=30); `api.move.full-turn` 440.6000 (n=8, p95 n/a). The 8-in-flight
    API rows (e.g. `api.health.concurrency-8` 12.0 ms vs 0.6 ms sequential)
    measure the test-pool loopback and are **not** deployment concurrency
    behaviour; the report says so explicitly.
- Bundle size: **1,596.65 kB / 434.15 kB gzip** at HEAD `6fae6fd`
  (orchestrator review, 2026-12-17; Phase 1 baseline was 1.55 MB / 421 kB
  gzip). Phaser bundled whole remains the dominant cost; no code-splitting
  was applied in Phase 2.
- Server latency: see Worker API rows above; `api.state.read.40ply` p50
  15.10 ms, `api.move.full-turn` p50 440.60 ms including the mock provider.
- Chess reconstruction latency: 40-ply branch replay p50 77.0-91.3 ms;
  398-ply replay p50 1411.87 ms; legal-move generation 0.746-59.147 ms
  depending on position; status ~0.06 ms.
- Long-history latency: 398-ply replay p50 1411.87 / p95 1424.91 ms;
  400-ply p50 1512.02 ms (n=19); 398-ply state serialise p50 0.1312 ms
  (p95 0.1376). Replay grows with line length because the Durable Object
  stores moves and every read rebuilds the position, regenerating legal moves
  and FENs at each ply.
- Provider latency reported separately: **mock adapter only**, measured on
  Node (see rows above). No real provider was called; real network/model
  latency is not represented here, and provider (Node) vs application
  (Workers runtime) figures are not additive.
- Hardware/environment: 13th Gen Intel Core i5-13400F, 16 logical cores at
  4100 MHz, 125.62 GiB RAM; Node 22.23.1 (V8 12.4.254.21-node.56, x64);
  Linux 7.2.8-200.fc44.x86_64; host local-workstation; load average at start
  4.08 / 4.91 / 6.43; commit `ed1473d` on `main`, working tree dirty (14
  files changed); corpus digest `59b-7ad00f0e`; source fingerprint
  `9e1ed0d0e5b40342685b656104cdbe1aa19e089f` (108 files).

**Cost-centre headline:** the dominant measured cost is full-line replay (a
398-ply replay is ~1.41 s p50), followed by the Phaser-dominated bundle;
detailed cost centres and the full tables are in `artifacts/bench/BASELINE.md`
§3-§7.

## 7. Independent review

- **Reviewer decision: APPROVED.** Independent review
  (`.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`, Agent J, 2026-10-24) was
  performed at tree HEAD `b29e6f0` (Phase 2B) and produced no CRITICAL or HIGH
  finding. Twelve invariants were checked - including the session-token
  channel, in-flight isolation, turn recovery, ambiguity handling, creation
  bounds, rules correctness against the oracle, over-length refusal,
  credential handling, attribution, per-branch tokens and the real E2E
  harness - and all held or were confirmed as documented trade-offs.
- **Findings:** 2 MEDIUM - **P2R-001** BYOK concurrency cap unreachable behind
  the total cap; **P2R-002** a recovered turn could clear another turn's
  pending slot; and 3 LOW - **P2R-003** `loadSavedGame` defaulted a missing
  provider to `jev`; **P2R-004** the inference guard had no alarm sweeper;
  **P2R-005** origin-less requests are accepted. All five are recorded in
  `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`.
- **Remediation:** P2R-001, P2R-002, P2R-003 and P2R-004 were fixed in commit
  `ed1473d` (**after** the reviewed tree `b29e6f0`). P2R-005 is accepted as a
  documented trade-off: the session token is the real gate, and non-browser
  clients carry no `Origin`. Phase 2C landed in `4344c80`; the packet was
  finalized at `7a93993` and docs HEAD is `6fae6fd`. The 2026-12-17
  post-acceptance note above records this ordering and the later corrections.
- **Remaining risks:** SEC-007 and SEC-009 are fixed (P2-REM-007,
  P2-REM-008); SEC-005 (per-game budget consumed by failed calls) and
  cookie-less evasion of per-visitor caps are accepted and documented;
  live-provider behaviour for Jev (Phase 1 verified only), Clef and OpenAI is
  not re-verified in this phase; the `Oracle` required status check is an
  admin step; branch-concurrency/in-flight-isolation tests run on the Node
  Durable Object harness rather than the Workers runtime; no deployment
  exists, `wrangler` is unauthenticated and the release workflow is untested.

## 8. Files requiring external inspection

| Path                                        | Symbol                                                               | Why                                                                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worker/src/game/handler.ts`                | `handleMove` recovery branch (~520-590) and commit block (~980-1030) | P2R-002 - the compare-and-swap anchor (`baseMoves`) and the guard against a different turn's pending slot.                                                                                                                     |
| `worker/src/security/inference-guard.ts`    | `decideReservation`                                                  | P2R-001 - sponsored-vs-BYOK concurrency split (independent caps).                                                                                                                                                              |
| `apps/web/src/state/persistence.ts`         | `loadSavedGame`                                                      | P2R-003 - provider validation that replaced the `jev` default.                                                                                                                                                                 |
| `worker/src/security/inference-guard.ts`    | `InferenceGuard.alarm`                                               | P2R-004 - the expiry-sweep alarm that was added.                                                                                                                                                                               |
| `worker/src/security/request.ts`            | `assertAllowedOrigin`                                                | P2R-005 - the accepted trade-off.                                                                                                                                                                                              |
| `worker/src/game/handler.ts`, `inflight.ts` | `handleBranch`, `InFlightResults`                                    | SEC-007 / P2-REM-007 - concurrent duplicate branch joins the in-flight registry and shares the owner result (confirmed by the independent review).                                                                             |
| `worker/src/providers/http.ts`              | `postJson` / `MAX_RESPONSE_BYTES`                                    | SEC-009 / P2-REM-008 - 1 MiB bounded response body enforced on content-length and streamed bytes (confirmed by the independent review).                                                                                        |
| `worker/src/providers/clef.ts:184`          | `if (!envelope.success)`                                             | A test-quality note: `envelope` is the Zod parse result, so the check is correct; the "not a recognised envelope" message is unreachable for the case it was written for because every field is optional. No behaviour change. |

## 9. Phase 3 readiness

### What is ready

- **A complete human-vs-Jev game.** The server is authoritative, the browser
  is a fast client, and the rules are validated twice - once in the browser
  for the animation, once on the server, which is the one that counts.
- **A complete offline/mock play mode.** The deployment advertises the mock
  as _"Mock (deterministic)"_ and the interface says, in the option itself,
  _"It is not a real model, and the interface says so wherever it appears."_
- **A working alternate-timeline viewer.** Branching costs **no** provider
  call - the alternatives are already on disk. The timeline shows the
  preference values and the note that preference is not a chance of winning.
- **A functioning, explicitly safe BYOK experience.** The key lives in a
  class instance that is deliberately not part of the serialisable state.
- **Reliable state recovery and idempotency.** A lease, an alarm sweep, a
  compare-and-swap on the branch, and a classification that never assumes an
  unanswered provider request was free.
- **Correct chess adjudication**, differentially verified against an
  independent engine.
- **A Playwright matrix** configured across chromium, firefox and webkit,
  plus three viewport classes with touch. The chromium project is green after
  the 2026-12-18 fixes (87 passed / 0 failed / 1 skipped); the historic
  six-project run was **not green** (20 failed / 4 skipped / 328 passed) and a
  full rerun is still required (§5).
- **A measured performance baseline** from `artifacts/bench/BASELINE.md`
  (single dirty-tree run, mock-provider/Miniflare only; see §6), with a
  reproducible command (`node scripts/bench/run.mts`).
- **A bounded, documented deployment procedure** (`docs/deployment/`), though
  no public deployment exists yet and the release workflow is untested.

### What is blocked

| Item                                                          | Why                                                                                                                                                                                                                                    | What would unblock it                                                                                                                                         |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Live Jev verification in this phase**                       | The full live suite is excluded from every gate by policy. One live BYOK decision through a local Worker (no operator key) was verified on 2026-12-18 (`jev-1.14.0`, `e4`→`e5`, 1.5 s); the full `pnpm test:live` suite was not rerun. | A credential plus an explicit, bounded call budget; the 2026-12-18 single-call check is recorded in `.agent/evidence/2026-12-18-remediation-verification.md`. |
| **Clef and OpenAI live behaviour**                            | No credentials for either provider exist in this environment. Their adapters are verified against documented contract fixtures only.                                                                                                   | Credentials, and a bounded live budget.                                                                                                                       |
| **GitHub required status checks**                             | The `Oracle` CI job exists but must be added to the repository's _required_ checks in the settings. That is a settings action, not a workflow change.                                                                                  | A repository administrator.                                                                                                                                   |
| **A deployment-wide per-visitor cap for cookie-less clients** | A client that discards cookies can evade the per-visitor caps; only the global caps and the platform rate limit bound it.                                                                                                              | A trustworthy client identity that survives without cookies - a platform feature, not an application one.                                                     |
| **Public deployment and release workflow**                    | No deployment exists; `wrangler` is unauthenticated on this host and the release workflow has not been run.                                                                                                                            | Operator credentials, GitHub environments and a first staging deploy (see `docs/deployment/README.md`).                                                       |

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
   contract, and adding one requires no change above the adapter - that was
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
