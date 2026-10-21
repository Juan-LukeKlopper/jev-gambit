# Jev's Gambit — Agent Work Ledger

**This file is the restart point.** On any session start, read this file, then
`git log --oneline -20`, then `git status`, before doing anything else.

## Current state

| Field | Value |
|---|---|
| **Current phase** | Phase 1 — Foundation and Architectural Integrity |
| **Current gate** | Phase 1 integration checklist (14 items) |
| **Git HEAD** | see `git rev-parse HEAD` |
| **Branch** | `main` |
| **Integration status** | Foundation scaffolding committed; workstreams in flight |
| **Known blockers** | None. Live provider credentials are absent — see "Live provider status". |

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

| Owner | Owns (exclusive) |
|---|---|
| Orchestrator | `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/src/app.ts`, `worker/src/security/**`, `worker/src/game/**`, `packages/contracts/**`, `.agent/**`, `docs/**`, `README.md`, `SECURITY.md`, `.github/**` |
| Agent A — Chess Core | `packages/chess-core/**` |
| Agent B — Frontend Game | `apps/web/**` |
| Agent C — Testing | `tests/**`, `playwright.config.ts` fixtures/helpers |
| Agent D — Backend | `worker/src/routes/**`, `worker/src/services/**`, `worker/src/chess/**` |
| Agent E — Provider Integration | `worker/src/providers/**` |
| Agent F — Security | `worker/src/security/**` (orchestrator retains merge authority), `docs/security/**` |
| Agent G — Infrastructure | `.github/**`, `scripts/**`, `docs/deployment/**` |

**Rule:** no two agents edit the same file without explicit coordination from
the orchestrator. If an agent needs a file it does not own, it asks.

**Rule:** implementation agents never run `git commit`. The orchestrator owns
history.

**Rule:** implementation agents never run `pnpm install`. Dependencies are
pre-installed by the orchestrator; new dependencies are requested.

## Commands already run

| Command | Result |
|---|---|
| `pnpm install` | OK — 217 packages, workerd + esbuild build scripts allowed via `allowBuilds` in `pnpm-workspace.yaml` |
| `pnpm --filter @jevs-gambit/worker exec wrangler --version` | `4.151.3` |
| `wrangler dev --port 8788 --local` + `curl` | OK — `HTTP 200`, workerd runtime functional |

## Verification state

See `.agent/evidence/` for per-phase evidence files. Nothing is verified until
it is recorded there with a command, an exit code and an output excerpt.

## Live provider status

No provider credentials are present in this environment. Consequence:

- The **mock** provider is the default and is fully exercised by the test suite.
- Jev / Clef / OpenAI adapters are implemented and verified against **documented
  contract fixtures**, not live calls.
- Any gate that requires live provider verification is recorded as
  `CODE_ACCEPTED / LIVE_PROVIDER_UNVERIFIED`. It is never reported as a pass.

## Immediate next actions

1. Land `packages/chess-core` (Agent A) and `worker/src/providers` (Agent E).
2. Land `worker/src/{app,security,game}` (orchestrator) and `worker/src/{routes,services}` (Agent D).
3. Land `apps/web` (Agent B).
4. Land test infrastructure (Agent C), then run the Phase 1 integration checklist.
5. Independent review → repair → re-verify → commit the phase checkpoint.
