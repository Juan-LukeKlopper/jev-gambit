# jev_gambit — compendium

generated 2026-12-18 · source of truth: `.agent/STATE.md` + `.agent/reviews/PHASE-2-REVIEW-PACKET.md` + `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md` · **regenerate, do not edit**

Project: **Jev's Gambit** — a browser chess game where the opponent is a decision model
(TypeSafe Jev) that is offered the complete set of legal moves and must choose one. The
server owns the rules, so the model cannot make an illegal move.

---

## In one paragraph

A playable chess game: a Phaser 4 browser client, a Cloudflare Worker that owns the
rules, and a Durable Object that holds authoritative game state, the branch tree, the
model's decision records and the idempotency records. **Phase 2 (engineering
stabilization, complete product experience, performance baseline and adversarial
verification) is ACCEPTED.** The browser now has provider selection, BYOK (visitors can
enter their own TypeSafe Jev key; a deployment with no owner key still offers BYOK + the
mock demo), alternate timelines, PGN export, resign/restart, local persistence and
keyboard/screen-reader accessibility. TypeSafe Jev was **live-verified in Phase 1**
(2026-10-21, six-call budget) and a **live BYOK round-trip through a local Worker with
no operator key was verified 2026-12-18** (`jev-1.14.0`, `e4`→`e5`, 1.5 s, one call);
Clef and OpenAI remain contract-fixture verified only. The independent review APPROVED
the tree at `b29e6f0` with 2 MEDIUM + 3 LOW findings (P2R-001…004 fixed in `ed1473d`,
P2R-005 accepted); Phase 2C landed in `4344c80`, the packet was finalized at `7a93993`,
and final docs HEAD before this pass is `6fae6fd`. A **2026-12-17 post-acceptance note**
plus the **2026-12-18 remediation verification** record documentation/env corrections,
the CI/dev signing-key fix, the release-payload fix, and open items — notably the full
six-project browser-matrix rerun after the fixes (`chromium` project is green:
87 passed / 0 failed / 1 skipped). No public deployment exists yet.

---

## Current state

| claim                            | value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | source                                                                                                                              | as of      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Phase                            | 2 **ACCEPTED** (with the 2026-12-17 post-acceptance remediation note); Phase 3 **PLANNED**                                                                                                                                                                                                                                                                                                                                                                                              | `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §1 + `.agent/STATE.md`                                                                    | 2026-12-17 |
| Git HEAD                         | `git rev-parse HEAD` (2026-12-18 remediation commit on top of `6fae6fd`); reviewed tree `b29e6f0`; final reviewed/packet SHA `7a93993`; Phase 2C `4344c80`; remediation `ed1473d`                                                                                                                                                                                                                                                                                                       | `git log --oneline`, orchestrator review 2026-12-17                                                                                 | 2026-12-17 |
| Commits                          | 16                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `git rev-list --count HEAD`                                                                                                         | 2026-12-17 |
| Unit tests                       | 1,177 passed / 75 files                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | orchestrator review at `6fae6fd` (2026-12-17); not re-run while writing this index                                                  | 2026-12-17 |
| Integration tests                | 35 passed / 9 files                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | orchestrator review at `6fae6fd` (2026-12-17)                                                                                       | 2026-12-17 |
| Security tests                   | 64 passed / 17 files                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | orchestrator review at `6fae6fd` (2026-12-17)                                                                                       | 2026-12-17 |
| Oracle tests                     | 97 passed / 1 file                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | orchestrator review at `6fae6fd` (2026-12-17)                                                                                       | 2026-12-17 |
| Total deterministic suite        | **1,373 passed / 102 files** (unit + integration + security + oracle)                                                                                                                                                                                                                                                                                                                                                                                                                   | sum of the four verified counts above; not re-run while writing this index                                                          | 2026-12-17 |
| Coverage gate                    | **1,276 passed / 101 files** (unit + integration + security); **93.46% statements / 93.7% lines**, thresholds met                                                                                                                                                                                                                                                                                                                                                                       | orchestrator review at `6fae6fd` (2026-12-17); `pnpm test:coverage` run                                                             | 2026-12-17 |
| End-to-end tests                 | **6 projects × 88 tests** (chromium, firefox, webkit, mobile, mobile-small, tablet). Historic full-matrix log: **328 passed / 4 skipped / 20 failed** (1.9h) — **not green**. After the 2026-12-18 fixes, Chromium project: **87 passed / 0 failed / 1 skipped** (the skip is the intentional fivefold deterministic-mock test); Firefox accessibility spec 5/5 passed; WebKit could not launch on this host (missing `gstreamer1.0-libav`). Full six-project matrix rerun **pending**. | `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §5; `.agent/evidence/2026-12-18-remediation-verification.md`; orchestrator run 2026-12-18 | 2026-12-18 |
| Live provider tests              | 5 passed — Phase 1 full suite (2026-10-21); excluded from every gate; one live BYOK decision through a local Worker (no operator key) verified 2026-12-18 (`jev-1.14.0`, `e4`→`e5`, 1,488 ms); full suite not rerun                                                                                                                                                                                                                                                                     | `pnpm test:live`; `.agent/evidence/2026-12-18-remediation-verification.md`; `.agent/STATE.md`                                       | 2026-12-18 |
| Live Jev latency                 | 250–355 ms per decision (Phase 1); 1,488 ms observed 2026-12-18 (single BYOK move through local Worker + provider call)                                                                                                                                                                                                                                                                                                                                                                 | `.agent/reviews/PHASE-1-REVIEW-PACKET.md`; provider_call telemetry 2026-12-18                                                       | 2026-12-18 |
| Live Jev model version           | `jev-1.13.0` on 2026-10-21; `jev-1.14.0` on 2026-12-18 (alias requested: `jev-latest`)                                                                                                                                                                                                                                                                                                                                                                                                  | live suite stdout (2026-10-21); provider_call telemetry (2026-12-18)                                                                | 2026-12-18 |
| Live Jev token usage             | 485–942 input tokens per decision (Phase 1); 950 input / 220 output on 2026-12-18                                                                                                                                                                                                                                                                                                                                                                                                       | live suite stdout (2026-10-21); provider_call telemetry (2026-12-18)                                                                | 2026-12-18 |
| Jev models available             | `jev-latest` (release 2026-10-22), `jev-preview` (release 2026-10-14)                                                                                                                                                                                                                                                                                                                                                                                                                   | `GET https://api.typesafe.ai/v1/models` (2026-12-18)                                                                                | 2026-12-18 |
| Independent review decision      | **APPROVED** at reviewed tree `b29e6f0` (Phase 2B, 2026-10-24): no CRITICAL/HIGH; 2 MEDIUM + 3 LOW; P2R-001…004 fixed in `ed1473d`; P2R-005 accepted trade-off                                                                                                                                                                                                                                                                                                                          | `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`; packet §7                                                                           | 2026-12-17 |
| Open findings / trade-offs       | No CRITICAL/HIGH open. SEC-005 (per-game budget consumed by failed calls) and cookie-less per-visitor-cap evasion accepted/documented; Oracle required-check admin step open; draw claiming not appliable by design; branch-concurrency tests on Node DO harness only                                                                                                                                                                                                                   | packet §2a, §4, §7; independent review                                                                                              | 2026-12-17 |
| Environment docs match the code  | yes — 23 Worker contract variables, 24 in `.env.example`, 28 documented, 4 platform bindings                                                                                                                                                                                                                                                                                                                                                                                            | `node scripts/check-env-parity.ts` → exit 0 (re-verified 2026-12-17 during this index update)                                       | 2026-12-17 |
| Web bundle                       | 1,596.65 kB / 434.15 kB gzip — Phaser bundled whole (Phase 1 baseline 1.55 MB / 421 kB gzip)                                                                                                                                                                                                                                                                                                                                                                                            | orchestrator review at `6fae6fd` (2026-12-17); packet §6                                                                            | 2026-12-17 |
| Performance baseline             | `artifacts/bench/BASELINE.md` generated 2026-10-24 by `node scripts/bench/run.mts`: **single run**, **dirty tree** (14 changed files at `ed1473d`), **mock provider / Miniflare only**; 398-ply replay p50 1.41 s, `api.state.read.40ply` p50 15.1 ms, `api.move.full-turn` p50 440.6 ms (mock)                                                                                                                                                                                         | `artifacts/bench/BASELINE.md`; `artifacts/bench/latest.json`; packet §6                                                             | 2026-12-17 |
| Tracked files / TypeScript files | 385 tracked / 245 `.ts`+`.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `git ls-files` (read 2026-12-17)                                                                                                    | 2026-12-17 |

**Not claims.** Clef and OpenAI Decisions are **contract-fixture verified only** — no
credential has ever been presented to either endpoint. TypeSafe Jev was live-verified in
Phase 1 (2026-10-21, hard six-call budget) and one live BYOK move was verified through a
local Worker with no operator key on 2026-12-18; the full `pnpm test:live` suite was not
rerun. The E2E suite runs against a local `wrangler dev` origin, not a public deployment;
**no deployment exists** and `wrangler` is unauthenticated on this host. The full
six-project Playwright matrix was **not rerun** after the 2026-12-18 fixes; the chromium
project is green (87 passed / 0 failed / 1 skipped). The performance baseline is a single
dirty-tree run against the mock provider and local Miniflare, not a clean before/after
comparison or a real-provider latency measurement.

---

## Authority and conflicts

There is **no machine-derived state document** in this project — nothing generates its own
numbers from artifacts. The highest rung that exists is a command that was actually run.
The table below says which rung each claim comes from.

| topic                                   | authoritative source                                                                                   | contradicted by                                                                                        | note                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test counts, gate results               | **Rung 1/4** — orchestrator review at `6fae6fd` (2026-12-17) + packet §5/§6 + `.agent/evidence/`       | stale README/compendium numbers corrected 2026-12-17; full E2E matrix was overstated before correction | Deterministic counts are from the review; the full E2E matrix is **not green** (historic log 20 failed / 4 skipped / 328 passed) and needs a rerun. |
| What the API is and what it guarantees  | **Rung 3** — `packages/contracts/src/api.ts`                                                           | `PLAN.md` (older shape)                                                                                | The contract is the published interface; `PLAN.md` predates it.                                                                                     |
| Why the architecture is shaped this way | **Rung 3** — `.agent/DECISIONS.md` ADR-001…015                                                         | —                                                                                                      | Each ADR records a decision, its reason and its consequences.                                                                                       |
| Phase status and gate evidence          | **Rung 4** — `.agent/reviews/PHASE-2-REVIEW-PACKET.md` + `.agent/STATE.md` 2026-12-17 update           | old Phase 1/2A next-actions blocks (removed/reconciled 2026-12-17)                                     | Packet records Phase 2 ACCEPTED with the post-acceptance remediation note and open operator/E2E items.                                              |
| Independent review and findings         | **Rung 4** — `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md` (tree `b29e6f0`, 2026-10-24)               | packet's stale SEC-007/SEC-009 rows (corrected 2026-12-17)                                             | Remediation `ed1473d` and Phase 2C `4344c80` landed **after** the reviewed tree; packet finalized at `7a93993`, docs HEAD `6fae6fd`.                |
| Security findings and their disposition | **Rung 4** — packet §2a/§2b/§4; `.agent/evidence/P2-*.md`; `.agent/reviews/PHASE-1-SECURITY-REVIEW.md` | —                                                                                                      | Phase 1 review kept as historical record; Phase 2 packet carries current dispositions (SEC-007/009 FIXED; SEC-005/cookie-less accepted).            |
| Performance numbers                     | **Rung 1/4** — `artifacts/bench/BASELINE.md` + `artifacts/bench/latest.json`; packet §6                | —                                                                                                      | Single run, dirty tree, mock provider / Miniflare only; no run-to-run spread and no real-provider latency.                                          |
| Release process, deployment, rollback   | **Rung 4** — `docs/deployment/`                                                                        | —                                                                                                      | `docs/deployment/ENVIRONMENT.md` is checked by `scripts/check-env-parity.ts` (exit 0 on 2026-12-17). No deployment exists.                          |
| Product pitch, quick start              | **Rung 5** — `README.md`                                                                               | —                                                                                                      | Prose; corrected 2026-12-17 (Phase 2 complete, 1,373 deterministic tests, BYOK, no deployment).                                                     |
| The original design intent              | **Rung 5** — `PLAN.md`                                                                                 | the contract, the ADRs, the live API                                                                   | Largely superseded. See §Stale.                                                                                                                     |

### Recorded disagreements

These are real conflicts between documents. They are **not** resolved silently.

1. **"Jev 1.14 is the newest release from 14 October"** — `PLAN.md`, and inherited from the
   original research. On 2026-10-21 the live `GET /v1/models` returned only `jev-latest`
   and `jev-preview` (released 2026-09-10) and the model that answered was `jev-1.13.0`,
   so the claim was wrong then. On 2026-12-18 `GET /v1/models` returns `jev-latest`
   (release 2026-10-22) and `jev-preview` (release 2026-10-14), and a live BYOK call
   answered with `jev-1.14.0` — the alias is now serving 1.14. The date and release
   details in `PLAN.md` remain unverified/stale, but the version reached 1.14 later.
2. **"The session token is rotated on every state change"** — `PLAN.md` and the earlier
   contract text. **Superseded.** The session _identifier_ is minted once and fixed for
   the life of a game; the token is re-minted on every response and is bounded by its
   scope (one game, one branch) and a two-hour expiry. The reason is in
   `worker/src/security/session-token.ts` and **ADR-010** in `.agent/DECISIONS.md`.
3. **Repository layout** — `PLAN.md` describes a `player-vs-jev/` tree with `src/game`,
   `api/`, `tests/`. The actual layout is the pnpm workspace in §Reading routes.
4. **UI layout** — `PLAN.md` has ASCII desktop and mobile mock-ups. The built client is in
   `apps/web/`; the mock-ups were a brief, not a spec.
5. **Phase 2 E2E result** — the packet formerly said "328 passed, 4 skipped on the full
   matrix run", omitting 20 failures in `artifacts/e2e-chromium.log`. **Corrected
   2026-12-17** in the packet §5 and post-acceptance note: the historic matrix is not
   green; the chromium project at `6fae6fd` was 86 passed / 1 failed / 1 skipped. After
   the 2026-12-18 test fixes, chromium is **87 passed / 0 failed / 1 skipped**; the full
   six-project matrix still needs a rerun.
6. **Review scope** — `PHASE-2-INDEPENDENT-REVIEW.md` names tree `b29e6f0` (Phase 2B),
   while the packet ends at `7a93993` / docs HEAD `6fae6fd`. **Recorded, not hidden:**
   remediation commit `ed1473d` and Phase 2C `4344c80` landed after the reviewed tree,
   and the packet's 2026-12-17 note states this ordering.

---

## Blocked

### Agent-finishable

| #   | blocker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | where                                                                                                                                  | notes                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Full Playwright matrix rerun is pending and the historic run was not green.** `artifacts/e2e-chromium.log` recorded 20 failed / 4 skipped / 328 passed (1.9h). The 2026-12-18 fixes landed: signing-key handling in `scripts/e2e-server.sh` / `scripts/dev.sh`, root `pnpm dev` wiring, CI timeouts, focus-visible test navigation, and responsive-resize waiting. Chromium project is now **87 passed / 0 failed / 1 skipped**; Firefox accessibility 5/5; WebKit could not launch on this host (missing `gstreamer1.0-libav`). | `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §5; `.agent/evidence/2026-12-18-remediation-verification.md`; `tests/e2e/**`; `scripts/*.sh` | Rerun all six projects (88 tests × 6) in CI or after installing the WebKit host libs, and record the result. Do not describe the full matrix as green until then. |
| 2   | **Branch-concurrency / in-flight-isolation tests run on the Node Durable Object harness only.** The real DO class is exercised, but not under the Workers pool.                                                                                                                                                                                                                                                                                                                                                                    | `.agent/evidence/P2-REM-007.md`; independent review "Test-quality findings"; `tests/integration/**`                                    | Add a Workers-runtime copy of the concurrent duplicate branch request test (two identical `POST /api/branch` calls, same `branchId`, one branch).                 |
| 3   | **No performance optimization applied yet.** Baseline measured 398-ply replay p50 ~1.41 s and a Phaser-dominated 1,596.65 kB / 434.15 kB gzip bundle; no before/after optimization run exists.                                                                                                                                                                                                                                                                                                                                     | `artifacts/bench/BASELINE.md`; packet §6, §9                                                                                           | Re-run the benchmark from a clean tree after fixes; evaluate dynamic board import / replay optimizations as measured work (Phase 3 recommendation).               |

Former Phase 1/2A blockers **closed in Phase 2** (do not reopen from older docs):
alternate-timelines UI is built (P2B-PROD-103); session token no longer travels in a URL
(SEC-P2-001 / SEC-008); concurrent duplicate branch requests share the first result
(P2-REM-007 / SEC-007); provider response bodies are bounded to 1 MiB (P2-REM-008 /
SEC-009); anonymous game creation is bounded by the create-game limiter (P2-SEC-005 /
P2-REM-006); fivefold adjudication, durable turn recovery, lifecycle bounds and an
independent rules oracle are in place (P2-CHESS-006/007/008, P2-CON-002/003, P2-REM-005).

### Person-blocked

| #   | blocker                                                                                                                                                                                                                                                                                                                                                                         | who             | why                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **No public deployment exists.** `wrangler` is unauthenticated on this host and GitHub environments/secrets are not configured. The release workflow was fixed and dry-run verified 2026-12-18 (self-contained payload, BYOK-only secrets via `--secrets-file`, requires environment secret `STATE_SIGNING_KEY`) but has not run on GitHub Actions.                             | the operator    | `docs/deployment/README.md` has the exact settings steps; `STATE_SIGNING_KEY` is required even for a mock/BYOK-only deployment; keep all provider keys unset and `SPONSORED_INFERENCE_ENABLED` off for BYOK-only. |
| 2   | **The `Oracle` CI job must be added to the repository's required status checks.** It exists as a job but that is a repository-settings action.                                                                                                                                                                                                                                  | the operator    | Add `Oracle` under GitHub required status checks (admin step).                                                                                                                                                    |
| 3   | **Clef and OpenAI Decisions have no credentials.** Their adapters pass contract-fixture tests only; wire formats are unconfirmed against live endpoints.                                                                                                                                                                                                                        | the operator    | Needs an account for each provider and a bounded live budget.                                                                                                                                                     |
| 4   | **Full live Jev suite was not rerun.** Phase 1 verified the five-test suite (2026-10-21, six-call budget); a single live BYOK decision through a local Worker with no operator key was verified 2026-12-18 (`jev-1.14.0`, `e4`→`e5`, 1,488 ms, one call). `pnpm test:live` remains excluded from every gate by policy.                                                          | the operator    | Optional: run the bounded `pnpm test:live` suite again (up to six calls) and record the result in evidence.                                                                                                       |
| 5   | **Sponsorship is an operator decision.** `SPONSORED_INFERENCE_ENABLED` is off by default; a deployment with no owner keys still serves the mock demo and BYOK options and spends nothing.                                                                                                                                                                                       | the operator    | Keep it off for BYOK-only; turning it on deliberately for a sponsored demo requires tight `INFERENCE_HOURLY_BUDGET` and `STATE_SIGNING_KEY`.                                                                      |
| 6   | **Accepted trade-offs remain documented, not fixed:** SEC-005 (per-game budget is consumed by failed calls; the deployment-wide hourly cap is the real bound); cookie-less evasion of per-visitor caps (global caps + platform rate limit remain the bound); draw claiming is not appliable by design (ADR-014, no claim control shown); first-failure provider error contract. | design/operator | Recorded in packet §4/§9 and the independent review; do not represent them as closed defects.                                                                                                                     |

---

## What is explicitly not to be done

| boundary                                                                                                                                                                        | set by                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| The model may only ever return the **identifier** of one server-generated candidate. It never generates chess notation, and the applied move is the one the server _looked up_. | ADR-003; `worker/src/game/decision.ts`                                                                                                             |
| A provider selection outside the candidate set must **fail closed**. Never substitute another move and never report it as the model's decision.                                 | ADR-003; `packages/contracts/src/api.ts`                                                                                                           |
| The browser may never submit a legal-move list, a position, a provider or an upstream URL.                                                                                      | ADR-001; `packages/contracts/src/api.ts` (all schemas are `.strict()`)                                                                             |
| A visitor's credential is never persisted, logged, returned or written to telemetry. It is used for one call and discarded.                                                     | ADR-007; `worker/src/providers/credentials.ts`, `apps/web/src/state/credentials.ts`                                                                |
| No generic provider proxy, no client-supplied upstream URL, no forwarded headers.                                                                                               | ADR-005; `worker/src/routes/`                                                                                                                      |
| Draw claims are reported but not appliable; the interface must not advertise a claim control until an endpoint exists.                                                          | ADR-014; `packages/contracts/src/api.ts`                                                                                                           |
| The live provider suite is bounded by a hard six-call budget and is excluded from every release gate.                                                                           | `tests/live/jev.live.test.ts`; `vitest.config.ts`                                                                                                  |
| A bare `vitest run` must never spend money or take half an hour. `live` and `perft` are reached only by naming their own config; `oracle` is a fast root project (~11 s).       | `vitest.config.ts` (fixed 2026-10-22, SEC-011; oracle added P2-REM-004)                                                                            |
| The deep perft run is a validation exercise, not a per-commit gate; it was not run in Phase 2.                                                                                  | `vitest.perft.config.ts`; packet §3                                                                                                                |
| An application-owned key must never reach the browser bundle.                                                                                                                   | `.github/workflows/ci.yml`; `scripts/check-no-secrets.sh`; a `SECURITY.md` disclosure policy is still a Phase 3 deliverable and does not exist yet |
| Phase gates are not passed by redefinition. A phase is `ACCEPTED` only with recorded execution evidence; the 2026-12-17 note records corrections and open items honestly.       | `.agent/STATE.md` §"Phase state machine"; packet post-acceptance note                                                                              |

---

## Reading routes

If you need X, read Y — not Z.

| you need                                    | read                                                                                                                                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What the API is, exactly                    | `packages/contracts/src/api.ts` — the whole file is the contract, and every schema is `.strict()`                                                                                                                                  |
| Why the system is shaped this way           | `.agent/DECISIONS.md` — ADR-001…015, each with its reason and consequences                                                                                                                                                         |
| Whether a phase actually passed             | `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §1–§9 + `.agent/STATE.md` 2026-12-17 update; Phase 1 packet is historical                                                                                                                |
| What is wrong with it, and how it was shown | `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §2a/§2b/§4; `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`; `.agent/evidence/P2-*.md`; Phase 1 security review is the historical record                                                  |
| Current open work and operator items        | `.agent/STATE.md` §"2026-12-17 update" and §"Immediate next actions"; packet post-acceptance note                                                                                                                                  |
| The rules engine                            | `packages/chess-core/src/game.ts` (the wrapper), `packages/chess-core/src/moves.ts` (id to candidate), `packages/chess-core/src/status.ts` (terminal vs claimable)                                                                 |
| Where a move is actually applied            | `worker/src/game/handler.ts` — `handleMove`; then `worker/src/game/turn.ts` (`runModelTurn`) and `worker/src/game/decision.ts` (`resolveSelectedCandidate`)                                                                        |
| Where the rules are actually owned          | `worker/src/game/handler.ts` `handleMove` → `buildGame` → `packages/chess-core`; the browser's copy is for UX only                                                                                                                 |
| The provider wire formats                   | `worker/src/providers/{jev,clef,openai}.ts` and `worker/src/providers/fixtures/` — each provider's own shape, including OpenAI's array-shaped probabilities                                                                        |
| What stops the deployment spending money    | `worker/src/security/inference-guard.ts`, `worker/src/game/guard-client.ts`, `worker/src/game/handler.ts` `guardReservation`; create-game limiter in `worker/src/security/create-game-limiter.ts`                                  |
| How the browser talks to the server         | `apps/web/src/api/client.ts` — every response validated against the contract before use; token in `Authorization` header, never a URL                                                                                              |
| How to run it                               | `README.md` §Quick start; `scripts/dev.sh`, `scripts/e2e-server.sh`                                                                                                                                                                |
| How to deploy it, and env reference         | `docs/deployment/README.md`, `docs/deployment/ENVIRONMENT.md`, `docs/deployment/ROLLBACK.md`; no deployment exists yet                                                                                                             |
| Performance baseline and cost centres       | `artifacts/bench/BASELINE.md` (single dirty-tree mock/Miniflare run) + packet §6                                                                                                                                                   |
| **The actual text of everything, offline**  | **`jev_gambit_compendium-dump.txt`** — every project text file inlined, each behind a header with its SHA-256, size and date. Git-ignored; run `tools/compile_compendium.sh` first; see §Regenerating.                             |
| The file inventory this index cites         | `jev_gambit_compendium-inventory.json` — last regenerated 2026-10-22; **stale relative to 2026-12-17 edits** (not regenerated because the working tree was dirty with concurrent remediation edits; regenerate from a clean tree). |
| What previous sessions tried                | `AGENTLOG.md` at the project root — **untracked by convention**; read directly                                                                                                                                                     |

---

## Stale and superseded

Kept, dated, not deleted — a deleted status document is unrecoverable history.

| document / claim                                                                                                     | dated      | superseded by                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLAN.md`                                                                                                            | 2026-10-21 | The contract, ADR-001…015 and the live API. Its "Jev 1.14" claim is wrong; its repository layout and UI mock-ups are a brief, not a spec. Retained as the original design intent.                                                                                                                                                                                                                        |
| `.agent/reviews/PHASE-1-REVIEW-PACKET.md` and `.agent/reviews/PHASE-1-SECURITY-REVIEW.md`                            | 2026-10-22 | **Kept as written** as the Phase 1 historical record. Phase 2 dispositions are in the Phase 2 packet §2a; Phase 1's 394-test / 33-E2E counts and REJECTED decision are historical, not current.                                                                                                                                                                                                          |
| `.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`                                                                       | 2026-10-24 | **Kept as written.** It reviewed tree `b29e6f0` (Phase 2B), before remediation `ed1473d` and Phase 2C `4344c80`. The packet post-acceptance note (2026-12-17) records that ordering and later fixes/corrections.                                                                                                                                                                                         |
| Old Phase 2 packet claims (duplicate §7/§8, placeholders, SEC-007/SEC-009 "still open", "328 passed, 4 skipped" E2E) | 2026-10-24 | **Corrected in place 2026-12-17 and updated 2026-12-18** in `.agent/reviews/LATEST-REVIEW-PACKET.md` == `PHASE-2-REVIEW-PACKET.md`: SEC-007/SEC-009 marked FIXED with evidence, §6 filled from `artifacts/bench/BASELINE.md`, §5 states the historic matrix honestly (20 failed / 4 skipped / 328 passed), notes chromium 87/0/1 after 2026-12-18 fixes, and says the full six-project rerun is pending. |
| `artifacts/bench/BASELINE.md` as a "clean" baseline                                                                  | 2026-10-24 | Generated once from a **dirty** tree (14 changed files) at `ed1473d` against mock provider / Miniflare only. Valid as a recorded baseline/cost-centre snapshot; a clean rerun is required before treating it as reproducible comparison.                                                                                                                                                                 |
| Session-token wording in `packages/contracts/src/api.ts` and `worker/src/game/idempotency.ts`                        | 2026-10-22 | **Corrected in place** — both describe the fixed session identifier. See ADR-010 and §Recorded disagreements item 2.                                                                                                                                                                                                                                                                                     |

---

## Regenerating

**The dump** — rebuilds `jev_gambit_compendium-dump.txt` from the tracked text files.
**It is git-ignored, and the generator is committed.** The dump is a derived snapshot
of every tracked file: committing it would double the clone size and add a
megabyte of duplicated source to every diff. Run the command to produce it;
it takes about a second.

```bash
cd /home/jl/jev_gambit && tools/compile_compendium.sh
```

It reads `git ls-files`, excludes regenerable test artifacts (`coverage/`,
`test-results/`, `playwright-report/`, `dist/`, `build/`), excludes the secret-bearing
`.env` (which is untracked and never inlined), excludes `AGENTLOG.md` (the host
convention is that it is never committed, and inlining it here would commit it by another
route), and excludes the compendium's own three files so the dump never contains a copy of
itself. Each inlined file is preceded by a header carrying its path, SHA-256, byte size and
modification date.

**The inventory** — rebuilds `jev_gambit_compendium-inventory.json`:

```bash
cd /home/jl/jev_gambit && python3 /home/jl/.config/opencode/skills/project-compendium/scripts/inventory.py \
  . .agent .github .gitignore .prettierrc.json .prettierignore .env.example \
  --json jev_gambit_compendium-inventory.json --verify-sidecars
```

The inventory covers the tree **as it stands**, so it also contains the regenerable
`coverage/` and `playwright-report/` files; their digests churn on every test run. It was
**not regenerated on 2026-12-17** because concurrent remediation edits left the working
tree dirty; the committed inventory is dated 2026-10-22. Regenerate it from a clean tree
when the remediation edits land. For "what changed in the project content", diff the
tracked subset:

```bash
cd /home/jl/jev_gambit && tools/compile_compendium.sh /dev/null 2>/dev/null; \
  git diff --stat -- $(git ls-files)
```

**If the inventory and this index disagree, the index is stale and must be rewritten
rather than patched.** Regenerate the dump first, then rewrite the affected rows with the
path and date each claim was read from.

---

_Every number in this index was read from the 2026-12-17 orchestrator review facts, the
2026-12-18 remediation verification, the cited `.agent/reviews/` and `.agent/evidence/`
files, `artifacts/bench/BASELINE.md`, or commands run while writing this index. The
deterministic suites were re-run 2026-12-18 (unit 1,177 / integration 35 / security 64 /
oracle 97); the full six-project browser matrix remains pending. The Git HEAD and commit
count are the values as they stood at `6fae6fd`; read them from `git rev-parse HEAD` rather
than from here after new commits._
