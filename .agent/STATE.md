# Jev's Gambit — Agent Work Ledger

**This file is the restart point.** On any session start, read this file, then
`git log --oneline -20`, then `git status`, before doing anything else.

## Current state

| Field                  | Value                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Current phase**      | **Phase 2 — Engineering Stabilization, Complete Product Experience, Performance and Adversarial Verification**                                                                                                                                                                                                                            |
| **Current gate**       | **Phase 2A — Mandatory Engineering Stabilization (hard integration gate)** — active                                                                                                                                                                                                                                                       |
| **Git HEAD**           | see `git rev-parse HEAD` (audit baseline `34f17a731eea00a4440ddf310fa5fafde177df87` verified = HEAD at Phase 2 start)                                                                                                                                                                                                                     |
| **Branch**             | `main`                                                                                                                                                                                                                                                                                                                                    |
| **Integration status** | Phase 1 ACCEPTED at `34f17a7`. Phase 2A stabilization **in progress**; the work is uncommitted in the working tree. All eight engineer claims were independently verified against current code — see `.agent/evidence/P2A-claim-verification.md`. Six corrective slices are running (P2-REM-001…006).                                     |
| **Known blockers**     | No live credentials except TypeSafe Jev (live-verified 2026-10-21 with a hard six-call budget). Clef and OpenAI remain contract-fixture verified only. **The Playwright suite currently fails (23 of 33) because of the anonymous create-game limiter — see P2-REM-006.** Firefox and WebKit are being installed for the Phase 2C matrix. |

## Phase state machine

```
PLANNED → IMPLEMENTING → INTEGRATING → VERIFYING → REVIEWING → ACCEPTED
                ↑                          │
                └── REJECTED → REPAIRING ───┘
```

A phase becomes `ACCEPTED` only when every exit check has **actual execution
evidence** recorded in `.agent/evidence/`. An orchestrator cannot reword a gate
to make it pass.

## Active tasks

See `.agent/TASKS.json` for the authoritative task list and states.
Valid states: `NOT_STARTED`, `IN_PROGRESS`, `IMPLEMENTED`, `TESTED`, `REVIEWED`,
`INTEGRATED`, `ACCEPTED`, `BLOCKED`, `REJECTED`.

## Ownership boundaries (Phase 2 — roles A–J, supersedes the Phase 1 table)

| Owner                          | Owns (exclusive)                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestrator                   | `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/src/app.ts`, `.agent/**`, `docs/**`, `README.md`, `PLAN.md`, `SECURITY.md`, `.github/**`, integration commits, phase review packets, gate runs |
| Agent A — Chess Correctness    | `packages/chess-core/**`, chess rules tests, perft/oracle tooling (`scripts/oracle/**`)                                                                                                                                                                                                                                         |
| Agent B — Durable State        | `worker/src/game/**` (turn lifecycle, idempotency, store, handler), `worker/src/game/__tests__/**` — **excluding `worker/src/game/guard-client.ts` and `worker/src/game/budget.ts`**                                                                                                                                            |
| Agent C — Security             | `worker/src/security/**`, `worker/src/game/guard-client.ts`, `worker/src/game/budget.ts`, `worker/src/routes/**`, `packages/contracts/**` (schema changes), `worker/wrangler.jsonc` bindings, and the token-channel edit inside `apps/web/src/api/client.ts`; nothing else in `apps/web/**`                                     |
| Agent D — Game UI              | Phaser board engine, animations, interaction (`apps/web/src/game/**`)                                                                                                                                                                                                                                                           |
| Agent E — Product UX           | Layout, onboarding, accessibility, responsive design, panels (`apps/web/src/ui/**`, `apps/web/src/app.ts`, `apps/web/src/main.ts`, `apps/web/src/state/**`)                                                                                                                                                                     |
| Agent F — Timeline Experience  | Branch navigation, alternatives, probability visualization (`apps/web/**` branch/timeline surfaces)                                                                                                                                                                                                                             |
| Agent G — Testing              | `tests/**` (Playwright specs, fixtures, fault injection), `tests/e2e/**`                                                                                                                                                                                                                                                        |
| Agent H — Performance          | `scripts/bench/**`, benchmark reports in `artifacts/**`                                                                                                                                                                                                                                                                         |
| Agent I — CI/Release           | `.github/workflows/**`, `scripts/**`, `docs/deployment/**`                                                                                                                                                                                                                                                                      |
| Agent J — Independent Reviewer | No implementation ownership. Reviews the integrated tree; may not approve code it authored.                                                                                                                                                                                                                                     |

**Rule:** no two agents edit the same file without explicit coordination from
the orchestrator. If an agent needs a file it does not own, it asks.

**Rule:** implementation agents never run `git commit`. The orchestrator owns
history.

**Rule:** implementation agents never run `pnpm install`. Dependencies are
pre-installed by the orchestrator; new dependencies are requested.

## Commands already run

| Command                                                     | Result                                                                                                |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm install`                                              | OK — 217 packages, workerd + esbuild build scripts allowed via `allowBuilds` in `pnpm-workspace.yaml` |
| `pnpm --filter @jevs-gambit/worker exec wrangler --version` | `4.151.3`                                                                                             |
| `wrangler dev --port 8788 --local` + `curl`                 | OK — `HTTP 200`, workerd runtime functional                                                           |

## Verification state

See `.agent/evidence/` for per-phase evidence files. Nothing is verified until
it is recorded there with a command, an exit code and an output excerpt.

## Live provider status

**TypeSafe Jev: LIVE VERIFIED** (2026-10-21).

`pnpm test:live` runs five tests against the real `api.typesafe.ai` through the
real adapter code path. All five pass. Observed on the live API:

- `POST /v1/systemone` → `HTTP 200` in 250–300 ms per decision.
- The model that answers is **`jev-1.13.0`**; the request alias was `jev-latest`.
- `GET /v1/models` returns exactly two names: `jev-latest` and `jev-preview`
  (both released 2026-09-10). **The weekend plan's claim that "Jev 1.14
  (`jev-1.14.0`) is the newest release from 14 October" is stale and wrong.**
- `usage.input_tokens` observed between 485 and 942 per decision depending on
  the number of candidates; `output_tokens` between 30 and 220 and free of charge.
- The response carries `answers.<id>.probabilities` as an **object** keyed by
  candidate id, exactly as TypeSafe documents, and the values sum to ≈ 1.
- A bad credential returns `HTTP 401` and the adapter maps it to
  `ProviderError('authentication')`.

The live suite is bounded by a **hard call budget of 6** enforced by a counter
in the test file, so a mistaken loop cannot run up a bill. It is excluded from
`pnpm check` and from every release gate.

**Clef and OpenAI Decisions: CODE ACCEPTED / LIVE PROVIDER UNVERIFIED.** No
credentials for either are present in this environment. Their adapters are
verified against documented contract fixtures only.

**Security note:** Jev does no chess validation. Given a deliberately
nonsensical candidate set (White's opening moves offered to Black), the live
model happily selected `e2e4` — a move that is illegal in the real position.
This is direct evidence for the central design property: the provider must be
offered only server-generated legal moves, and the returned identifier must be
re-validated against that set. The API would never have caught it.

## Immediate next actions (Phase 2)

1. **Phase 2A corrective slices are running** (all dispatched 2026-10-22):
   - P2-REM-001 / P2-REM-002 (Agent C) — the `turn-ambiguous`,
     `game-length-limit` and `branch-limit` codes are missing from the
     contract's `errorCodeSchema`, so the browser cannot parse the server's
     recovery guidance or its limit refusals.
   - P2-REM-003 (Agent A) — the oracle's seeded-long-game test used a vacuous
     helper that never called python-chess.
   - P2-REM-004 (Agent I + orchestrator) — the oracle ran in no gate and was
     excluded from typecheck; the environment-parity CI gate fails with 18
     errors after the eight new Worker variables and two new bindings.
   - P2-REM-005 (Agent B2) — game lifecycle bounds and the eight
     turn-lifecycle fault boundaries had **no tests** while the ledger marked
     them TESTED.
   - P2-REM-006 (Agent C2) — the anonymous create-game limiter denies service
     to cookie-less visitors and broke the Playwright suite.
2. **Orchestrator integration after the slices land:** re-run every gate
   (format, lint, typecheck, build, unit, integration, security, e2e on all
   three browsers), then commit the Phase 2A checkpoint.
3. **Phase 2B** under the frozen contract in `.agent/PHASE-2B-CONTRACT.md`:
   Agents D (board), E (product UX, BYOK, persistence), F (timeline), with
   G on the end-to-end suite.
4. **Phase 2C:** benchmark baseline, evidence-based optimization, the full
   browser matrix, failure injection, independent review, Phase 2 packet.

## Gate state recorded by the orchestrator (2026-10-23, on the uncommitted tree)

| Gate                               | Result                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                | pass after the in-flight files were formatted                                                                                                                                                                                            |
| `pnpm lint`                        | **red** — 45 errors, all in `scripts/bench/**` (the interrupted performance agent's files); re-dispatched                                                                                                                                |
| `pnpm typecheck`                   | **pass** (all 7 packages)                                                                                                                                                                                                                |
| `pnpm build`                       | pass (web bundle 1,596 kB / 434 kB gzip)                                                                                                                                                                                                 |
| `pnpm test:unit`                   | **46 files, 564 tests passed**                                                                                                                                                                                                           |
| `pnpm test:integration`            | 9 files, 35 tests passed                                                                                                                                                                                                                 |
| `pnpm test:security`               | 17 files, 64 tests passed                                                                                                                                                                                                                |
| `node scripts/check-env-parity.ts` | **exit 0**                                                                                                                                                                                                                               |
| `pnpm test:e2e`                    | **red** — the new landing screen disables Play until an opponent is chosen, so the old specs (which clicked Play straight away) fail. Correct product behaviour; the specs are being updated. Verified the real path manually meanwhile. |
| `pnpm test:live`                   | not run — excluded from every gate by policy; Jev live-verified 2026-10-21                                                                                                                                                               |

**Browsers:** chromium, firefox and webkit all launch. WebKit needed a
rootless library prefix (Fedora 44 host, no sudo) — see AGENTLOG.md.
