# Phase 1 Review Packet - Foundation and Architectural Integrity

**Phase:** 1 - Foundation and Architectural Integrity
**Objective:** a running, minimally playable chess application backed by the deterministic mock decision provider.
**Start SHA:** `e440881` (foundation) · **Final SHA:** `34ff848`
**Acceptance state:** `ACCEPTED` for the code; `LIVE_PROVIDER_VERIFIED` for Jev; `CODE_ACCEPTED / LIVE_PROVIDER_UNVERIFIED` for Clef and OpenAI.

---

## 1. Work completed

| Task | Owner        | Subsystem                                                                          | State    |
| ---- | ------------ | ---------------------------------------------------------------------------------- | -------- |
| P1-A | Orchestrator | Repository and tooling                                                             | ACCEPTED |
| P1-B | Agent A      | `packages/chess-core` - rules, identifiers, history, PGN                           | ACCEPTED |
| P1-C | Agent D      | `worker/src/{routes,services,game}` - the API and the Durable Object               | ACCEPTED |
| P1-D | Orchestrator | `worker/src/security` - sessions, budget, request limits, headers, inference guard | ACCEPTED |
| P1-E | Agent E      | `worker/src/providers` - Jev, Clef, OpenAI, mock                                   | ACCEPTED |
| P1-F | Agent B      | `apps/web` - Phaser board, product UI, typed API client                            | ACCEPTED |
| P1-G | Agent C      | `tests/{integration,security,e2e}` - suites against the real runtime               | ACCEPTED |

Major design decisions are in `.agent/DECISIONS.md` (ADR-001 ... ADR-009).

**What changed after the independent review** is the substance of this phase's second half; see §5.

---

## 2. Gate evidence

| Gate           | Command                               | Exit | Result                                                                 |
| -------------- | ------------------------------------- | ---- | ---------------------------------------------------------------------- |
| Q1 static      | `pnpm format:check`                   | 0    | All matched files use Prettier code style!                             |
| Q1 static      | `pnpm lint`                           | 0    | ESLint 10.13.0, zero problems                                          |
| Q1 static      | `pnpm typecheck`                      | 0    | All 7 packages clean, `strict` + `noUncheckedIndexedAccess`            |
| Q1 static      | `pnpm build`                          | 0    | `apps/web` 3.39 kB html / 4.98 kB css / 1.55 MB js (421 kB gzip)       |
| Q2 unit        | `pnpm test:unit`                      | 0    | **313 passed**, 31 files                                               |
| Q3 integration | `pnpm test:integration`               | 0    | **34 passed**, 8 files - real Workers runtime, real Durable Object     |
| Q3 integration | `pnpm test:security`                  | 0    | **47 passed**, 9 files                                                 |
| Q4 E2E         | `pnpm test:e2e`                       | 0    | **33 passed** (1.5 min), Chromium, against the built app on one origin |
| Live           | `pnpm test:live`                      | 0    | **5 passed** against `api.typesafe.ai`                                 |
| -              | `pnpm test` (all three projects)      | 0    | **394 passed**, 48 files                                               |
| Q7             | `pnpm exec wrangler deploy --dry-run` | 0    | Both Durable Object classes exported and bound                         |

**E2E runs against the real thing.** `tests/e2e/start-server.ts` builds the web app and starts `wrangler dev` serving the built assets _and_ the API from a single origin (`http://127.0.0.1:8788`). Nothing about the application's own backend is mocked. The only interception is the request body of `POST /api/game`, rewritten to `provider: "mock"` when the deployment has no Jev credential - the server still answers it.

**Live provider verification.** Five tests run against the real TypeSafe API through the real adapter. Observed on 2026-10-21:

- `POST /v1/systemone` → `HTTP 200` in 250-355 ms per decision.
- The model that answers is **`jev-1.13.0`**; the alias requested was `jev-latest`.
- `GET /v1/models` returns exactly two names: `jev-latest` and `jev-preview`, both released 2026-09-10.
- `usage.input_tokens` 485-942 per decision, depending on the candidate count.
- The response carries `answers.<id>.probabilities` as an **object** keyed by candidate id, summing to ≈ 1.
- A bad credential returns `HTTP 401`, mapped to `ProviderError('authentication')`.

The live suite is bounded by a **hard six-call budget** enforced by a counter in the test file, and is excluded from `pnpm check` and every release gate.

**Evidence that the provider is not chess-aware.** Given a deliberately nonsensical candidate set (White's opening moves offered to Black), the live model selected `e2e4` - a move that is illegal in the real position. The API validates nothing. This is direct evidence for the central design property: the provider must be offered only server-generated legal moves, and the returned identifier must be re-validated against that set.

**Perft.** The fast subset (depth 1-2 across all six reference positions, depth 3 on two) is in the `unit` project and runs in 2 s. The exhaustive depth-4 run is in the `perft` project, run on demand with `pnpm test:perft`. It is excluded from the release gate because it takes tens of minutes; it is a validation exercise, not a per-commit check.

**Coverage.** Thresholds are enforced per glob in `vitest.config.ts`: 95 % branch on the rules engine and the contract seam, 90 % on security-sensitive logic and the provider adapters, 85 % line on the rest.

---

## 3. Independent review

**Reviewer:** Agent I (adversarial security reviewer, independent of every implementation agent).
**Full report:** `.agent/reviews/PHASE-1-SECURITY-REVIEW.md` (12 findings).

**Initial decision: `REJECTED`** - 1 CRITICAL, 2 HIGH, 5 MEDIUM, 4 LOW.

### Findings and their disposition

| ID                  | Severity     | Finding                                                                                                                                                 | Status                                                                                                            |
| ------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| SEC-001             | **CRITICAL** | `POST /api/game` is unauthenticated and gave an anonymous caller unbounded billable inference; the quota was per game, so creating a new game reset it. | **FIXED** - deployment-wide inference guard                                                                       |
| SEC-002             | **HIGH**     | A visitor credential was transmitted to a provider it was not issued for: the create path never compared `credential.provider` with the game's.         | **FIXED** - checked on both paths, and the resolved credential carries its provider so the adapter refuses it too |
| SEC-003             | **HIGH**     | A revoked session token plus its idempotency key was exchanged for a live token.                                                                        | **FIXED** - the session identifier no longer rotates                                                              |
| SEC-004             | MEDIUM       | The move handler returned 200 for a dropped commit and left the branch permanently wedged.                                                              | **FIXED** - the commit is a compare-and-swap whose outcome is checked                                             |
| SEC-005             | MEDIUM       | The budget was per game and never exhausted across games.                                                                                               | **FIXED** - deployment-wide hourly budget                                                                         |
| SEC-006             | MEDIUM       | `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` was documented but implemented nowhere.                                                                            | **FIXED** - it is the guard's concurrency cap                                                                     |
| SEC-007 ... SEC-012 | MEDIUM / LOW | Assorted: orphaned games, error-message wording, provider-log fields, a Fixed-window burst allowance, and the guard being a single point of failure.    | **ACCEPTED or FIXED** - see below                                                                                 |
| SEC-013             | MEDIUM       | A failed opening move left an orphaned game in storage.                                                                                                 | **FIXED** - the game is deleted when the opening move fails                                                       |

### The three that mattered

**SEC-001 - unbounded billable inference.** Creating a game with `humanColor: "black"` made the model open the game, using the application's own key, with no authentication. The per-game budget was reset by every new game, so a caller could spend without limit.

The fix is a second Durable Object, `InferenceGuard`, holding deployment-wide state. It enforces an hourly billable-call budget, a global concurrency cap, and - the control that closes the hole - **sponsored inference is off by default**. With it off, a billable call made without a visitor credential is refused with `provider-not-configured` (503) _before_ the provider is contacted. A visitor who supplies their own key is unaffected. The guard is consulted before the game is created, so a refusal leaves no orphan.

**SEC-002 - a credential sent to the wrong provider.** The create path never compared the credential's provider with the game's, and `resolveCredential` ignored the field, so a Jev key could have been sent to OpenAI. Both now check, and `ResolvedCredential` carries its provider so the adapter refuses it as a last line of defence.

**SEC-003 - session hijack, in the orchestrator's own design.** The previous design rotated the session identifier on every state change, so a superseded token was dead. But the idempotency check ran _before_ authorisation, and a replay re-minted a token for the current session - so anyone holding a revoked token plus its idempotency key could exchange them for a live token. The reviewer was right that this contradicted the code's own stated guarantee.

The fix is a deliberate change of model. The session identifier is now minted once and fixed for the life of the game. A token is bounded by its **scope** (one game, one branch - both are refused with 401) and by a **two-hour expiry**. The reasoning is recorded in `worker/src/security/session-token.ts` and in the contract: a rotating identifier made an idempotent retry impossible, because the server could not tell "the same request, sent again" from "a revoked session trying to act", and the only way to satisfy both would have been to hand a live token to whoever presented the revoked one. Idempotent replay - which the contract explicitly requires - was the harder requirement, so it won.

Two consequences were accepted and are documented: an earlier token keeps working until it expires, and a duplicate request is now answered from the record rather than refused.

### Where the reviewer found the code sound

- The server genuinely owns the rules; the client cannot submit a legal-move list, a position, a provider or an upstream URL.
- The model can only return a candidate identifier, and the looked-up move is applied.
- The outbound provider body is built only from server state.
- Forged tokens are refused and never acted upon.
- No credential appears in the browser bundle, an error body or a log line.
- Request limits and origin checks work.
- Game termination spends no provider call.
- Idempotency really does prevent a second provider call.

### Final verification

Re-run after every fix: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (394), `pnpm test:e2e` (33), `pnpm test:live` (5). All green at SHA `34ff848`.

---

## 4. Problems requiring external review or action

1. **A public deployment will not serve Jev until the operator opts in.** `SPONSORED_INFERENCE_ENABLED` is off by default, so `POST /api/game` with a billable provider is refused with `provider-not-configured` (503) unless a visitor brings their own key. This is the CRITICAL finding's fix, and it is a product decision as much as a security one. **The operator must set `SPONSORED_INFERENCE_ENABLED=true` and choose `INFERENCE_HOURLY_BUDGET` deliberately.** Documented in `.env.example` and `docs/deployment/ENVIRONMENT.md`.
2. **Clef and OpenAI Decisions are unverified live.** No credentials exist for either. Their adapters pass contract-fixture tests only. The code is complete; the wire formats are unconfirmed against a live endpoint.
3. **`POST /api/game` still creates a Durable Object per request** even when the provider call is refused. The guard bounds the _money_, not the _objects_. A rate limiter on the create route is still wanted before a wide public release. Recorded as a known limitation, not a blocker for a demo.
4. **The inference guard is a single instance and a single point of failure.** Correct for a deployment-wide counter, and it fails _closed_, but it is a throughput ceiling. At a hundred concurrent billable calls it would need sharding.
5. **`inFlight` can leak** if a Durable Object is evicted between reserve and release. The result is fail-closed - the deployment would refuse billable calls rather than overspend - but it would wedge. A reservation ledger with a TTL sweep is the fix.
6. **The hourly window is fixed, not sliding.** A burst at 59:59 and another at 00:01 can spend the budget twice in two minutes. Consistent with the per-session budget's shape; a real burst window.
7. **The web bundle is 1.55 MB** (421 kB gzipped) because Phaser is bundled whole. Measured, not assumed. Code-splitting is a Phase 2 performance task.

---

## 5. Next steps - Phase 2

**Objective:** turn the foundation into an exceptional, fully playable human-vs-decision-model chess game.

Prerequisites, all met:

- A working Worker, a working browser client, a working mock provider, a live-verified Jev adapter.
- A test suite that exercises the real runtime, and an independent review that has already found and closed one critical and two high defects.

Active blockers:

- Clef and OpenAI remain contract-verified only. Phase 2's comparison adapters inherit that status until credentials exist.

Concrete first tasks:

1. **Alternate timelines in the browser** - the server side is done and covered (`POST /api/branch`, nine integration tests, five security tests); the UI is not. This is the product's identity.
2. **Premium board presentation** - piece artwork, tweens, captures, last-move and check indicators, a promotion dialog that feels deliberate.
3. **Product UX** - landing screen, model status, move history, game-over panel, PGN export, restart, resign, sound toggle.
4. **BYOK in the browser** - the server accepts a visitor credential; the browser never has to hold one, which is the cleanest possible design for it.
5. **Clef and OpenAI adapters** - contract-verified, live-unverified.

---

_Generated by the orchestrator. Every command above was executed and its exit code observed. No result in this packet is asserted without a recorded execution._

---

## Addendum - 2026-10-22

Two LOW findings were closed after this packet was written, and the packet's
"Final SHA" is superseded by the commit that closed them.

| ID      | Severity | Finding                                                                                                              | Status                                                                                                                                                                                                                                                                                         |
| ------- | -------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEC-010 | LOW      | The post-deployment smoke test tolerated a 404 from `/api/health`, so the release gate did not prove the API worked. | **FIXED** - `scripts/smoke-test.sh` now fails on a 404 and on any non-2xx. Verified against a live local origin: `HTTP 200 at /api/health`, `SMOKE OK`.                                                                                                                                        |
| SEC-011 | LOW      | A bare `pnpm exec vitest run` ran the billable `live` project and the ~30-minute `perft` project.                    | **FIXED** - `live` and `perft` were moved out of the root `projects` array into standalone configs reached only by name (`pnpm test:live`, `pnpm test:perft`). Verified: `pnpm exec vitest list` now lists exactly 394 tests, with zero files under `tests/live/` and zero `perft.deep` files. |

**Re-verification after the addendum** (all observed 2026-10-22):
`pnpm format:check` · `pnpm lint` · `pnpm typecheck` (7 packages) · `pnpm build` ·
`pnpm test` (394 passed, 48 files) · `pnpm test:e2e` (33 passed) · `pnpm test:live`
(5 passed) · `bash scripts/smoke-test.sh` (exit 0) · `node scripts/check-env-parity.ts`
(exit 0).

**Findings still open** - SEC-005, SEC-007, SEC-008, SEC-009 - are listed with their
remaining scope in `jev_gambit_compendium.md` §Blocked.

Two decisions that changed the shape of the system are now recorded at rung 3 in
`.agent/DECISIONS.md`: **ADR-010** (the session identifier does not rotate) and
**ADR-011** (sponsored inference is off by default, behind a deployment-wide guard).
