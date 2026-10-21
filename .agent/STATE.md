# Jev's Gambit — Agent Work Ledger

**This file is the restart point.** On any session start, read this file, then
`git log --oneline -20`, then `git status`, before doing anything else.

## Current state

| Field                  | Value                                                                    |
| ---------------------- | ------------------------------------------------------------------------ |
| **Current phase**      | Phase 1 — Foundation and Architectural Integrity                         |
| **Current gate**       | Phase 1 integration checklist (14 items)                                 |
| **Git HEAD**           | see `git rev-parse HEAD`                                                 |
| **Branch**             | `main`                                                                   |
| **Integration status** | Foundation scaffolding committed; workstreams in flight                  |
| **Known blockers**     | None. Live provider credentials are absent — see "Live provider status". |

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

## Ownership boundaries

| Owner                          | Owns (exclusive)                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestrator                   | `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/src/app.ts`, `worker/src/security/**`, `worker/src/game/**`, `packages/contracts/**`, `.agent/**`, `docs/**`, `README.md`, `SECURITY.md`, `.github/**` |
| Agent A — Chess Core           | `packages/chess-core/**`                                                                                                                                                                                                                                                                                                                |
| Agent B — Frontend Game        | `apps/web/**`                                                                                                                                                                                                                                                                                                                           |
| Agent C — Testing              | `tests/**`, `playwright.config.ts` fixtures/helpers                                                                                                                                                                                                                                                                                     |
| Agent D — Backend              | `worker/src/routes/**`, `worker/src/services/**`, `worker/src/chess/**`                                                                                                                                                                                                                                                                 |
| Agent E — Provider Integration | `worker/src/providers/**`                                                                                                                                                                                                                                                                                                               |
| Agent F — Security             | `worker/src/security/**` (orchestrator retains merge authority), `docs/security/**`                                                                                                                                                                                                                                                     |
| Agent G — Infrastructure       | `.github/**`, `scripts/**`, `docs/deployment/**`                                                                                                                                                                                                                                                                                        |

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

## Immediate next actions

1. Land `packages/chess-core` (Agent A) and `worker/src/providers` (Agent E).
2. Land `worker/src/{app,security,game}` (orchestrator) and `worker/src/{routes,services}` (Agent D).
3. Land `apps/web` (Agent B).
4. Land test infrastructure (Agent C), then run the Phase 1 integration checklist.
5. Independent review → repair → re-verify → commit the phase checkpoint.
