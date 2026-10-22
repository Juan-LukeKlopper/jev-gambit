# jev_gambit — compendium

generated 2026-10-22 · source of truth: `.agent/STATE.md` + `.agent/reviews/PHASE-1-REVIEW-PACKET.md` · **regenerate, do not edit**

Project: **Jev's Gambit** — a browser chess game where the opponent is a decision model
(TypeSafe Jev) that is offered the complete set of legal moves and must choose one. The
server owns the rules, so the model cannot make an illegal move.

---

## In one paragraph

A working, playable chess game: a Phaser 4 browser client, a Cloudflare Worker that owns
the rules, and a Durable Object that holds authoritative game state, the branch tree, the
model's decision records and the idempotency records. **Phase 1 (foundation) is complete
and accepted.** The game plays end to end against a deterministic mock model, and against
the live TypeSafe Jev API. The alternate-timelines feature — "What else would you have
played?" — is finished on the server and **not yet built in the browser**; that is the
centre of Phase 2.

---

## Current state

| claim                            | value                                                                   | source                                                      | as of      |
| -------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------- | ---------- |
| Phase                            | 1 **ACCEPTED**; Phase 2 not started                                     | `.agent/reviews/PHASE-1-REVIEW-PACKET.md` §1                | 2026-10-22 |
| Git HEAD                         | `a3fe2b2` (when this index was written)                                 | `git rev-parse HEAD`                                        | 2026-10-22 |
| Commits                          | 7                                                                       | `git rev-list --count HEAD`                                 | 2026-10-22 |
| Unit tests                       | 313 passed / 31 files                                                   | `pnpm exec vitest run --project unit`                       | 2026-10-22 |
| Integration tests                | 34 passed / 8 files                                                     | `pnpm exec vitest run --project integration`                | 2026-10-22 |
| Security tests                   | 47 passed / 9 files                                                     | `pnpm exec vitest run --project security`                   | 2026-10-22 |
| Total deterministic suite        | 394 passed / 48 files                                                   | `pnpm exec vitest list` (394 lines)                         | 2026-10-22 |
| End-to-end tests                 | 33 passed, 1.6 min                                                      | `pnpm exec playwright test` against `http://127.0.0.1:8788` | 2026-10-22 |
| Live provider tests              | 5 passed                                                                | `pnpm test:live`                                            | 2026-10-22 |
| Live Jev latency                 | 250–355 ms per decision                                                 | `tests/live/jev.live.test.ts` stdout                        | 2026-10-22 |
| Live Jev model version           | `jev-1.13.0` (alias requested: `jev-latest`)                            | live suite stdout, `provider_call` telemetry                | 2026-10-22 |
| Live Jev token usage             | 485–942 input tokens per decision                                       | live suite stdout                                           | 2026-10-22 |
| Jev models available             | `jev-latest`, `jev-preview` (both released 2026-09-10)                  | `GET https://api.typesafe.ai/v1/models`                     | 2026-10-22 |
| Independent review decision      | **REJECTED** → all CRITICAL/HIGH fixed and re-verified                  | `.agent/reviews/PHASE-1-SECURITY-REVIEW.md` §8              | 2026-10-22 |
| Open findings                    | 4 (SEC-005, SEC-007, SEC-008, SEC-009)                                  | §Blocked below                                              | 2026-10-22 |
| Findings closed after the packet | 2 (SEC-010, SEC-011)                                                    | the packet addendum, and §Blocked below                     | 2026-10-22 |
| Environment docs match the code  | yes — 17 contract vars, 18 in `.env.example`, 20 documented, 2 bindings | `node scripts/check-env-parity.ts` → exit 0                 | 2026-10-22 |
| Web bundle                       | 1.55 MB (421 kB gzip) — Phaser bundled whole                            | `pnpm build` output                                         | 2026-10-22 |
| TypeScript files                 | 211 tracked                                                             | `git ls-files \| wc -l`                                     | 2026-10-22 |

**Not claims.** Clef and OpenAI Decisions are **contract-fixture verified only** — no
credential has ever been presented to either endpoint. The E2E suite runs against a local
`wrangler dev` origin, not a public deployment. No deployment exists.

---

## Authority and conflicts

There is **no machine-derived state document** in this project — nothing generates its own
numbers from artifacts. The highest rung that exists is a command that was actually run.
The table below says which rung each claim comes from.

| topic                                   | authoritative source                                     | contradicted by                                  | note                                                                                              |
| --------------------------------------- | -------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Test counts, gate results               | **Rung 1** — the commands in §Current state, re-run      | the numbers in `README.md` and the review packet | Both agree as of 2026-10-22; re-run before quoting.                                               |
| What the API is and what it guarantees  | **Rung 3** — `packages/contracts/src/api.ts`             | `PLAN.md` (older shape)                          | The contract is the published interface; `PLAN.md` predates it.                                   |
| Why the architecture is shaped this way | **Rung 3** — `.agent/DECISIONS.md` ADR-001…009           | —                                                | Each ADR records a decision, its reason and its consequences.                                     |
| Phase status and gate evidence          | **Rung 4** — `.agent/reviews/PHASE-1-REVIEW-PACKET.md`   | `.agent/STATE.md` §"Immediate next actions"      | The packet is newer; the next-actions list in `.agent/STATE.md` still describes pre-Phase-1 work. |
| Security findings and their disposition | **Rung 4** — `.agent/reviews/PHASE-1-SECURITY-REVIEW.md` | —                                                | Full text, with reproduction procedures and evidence.                                             |
| Release process, deployment, rollback   | **Rung 4** — `docs/deployment/`                          | —                                                | `docs/deployment/ENVIRONMENT.md` is checked against the code by `scripts/check-env-parity.ts`.    |
| Product pitch, quick start              | **Rung 5** — `README.md`                                 | —                                                | Prose; the most likely to go stale.                                                               |
| The original design intent              | **Rung 5** — `PLAN.md`                                   | the contract, the ADRs, the live API             | Largely superseded. See §Stale.                                                                   |

### Recorded disagreements

These are real conflicts between documents. They are **not** resolved silently.

1. **"Jev 1.14 is the newest release from 14 October"** — `PLAN.md`, and inherited from the
   original research. **Wrong.** The live `GET /v1/models` on 2026-10-21 returns only
   `jev-latest` and `jev-preview`, both released 2026-09-10, and the model that answers is
   `jev-1.13.0`. Rung 1 beats rung 5.
2. **"The session token is rotated on every state change"** — `PLAN.md` and the earlier
   contract text. **Superseded.** The session _identifier_ is now minted once and fixed for
   the life of a game; the token is re-minted on every response and is bounded by its scope
   (one game, one branch) and a two-hour expiry. The reason is in
   `worker/src/security/session-token.ts`: a rotating identifier made an idempotent retry
   impossible, and the only way to have both was to hand a live token to whoever presented
   a revoked one. See ADR-010 in `.agent/DECISIONS.md` (to be added — the decision is
   currently recorded only in the code and the review packet).
3. **Repository layout** — `PLAN.md` describes a `player-vs-jev/` tree with `src/game`,
   `api/`, `tests/`. The actual layout is the pnpm workspace in §Reading routes.
4. **UI layout** — `PLAN.md` has ASCII desktop and mobile mock-ups. The built client is in
   `apps/web/`; the mock-ups were a brief, not a spec.

---

## Blocked

### Agent-finishable

| #   | blocker                                                                                                                                                                                                                                          | where                                                     | notes                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **The alternate-timelines UI is not built.** The server side is complete and covered (9 integration tests, 5 security tests); the browser has no branch control, no preference arrows and no "What else would you have played?" button.          | `apps/web/`                                               | Phase 2's first task. The API is `POST /api/branch`; the contract is in `packages/contracts/src/api.ts`.                                                 |
| 2   | **The session token travels in a URL query string** on `GET /api/game`. Query strings land in access logs and `Referer` headers. (SEC-008, MEDIUM.)                                                                                              | `apps/web/src/api/client.ts`, `worker/src/routes/game.ts` | Fix by moving the state read to a body-carrying request. This changes the published contract, so it belongs in Phase 2 with the rest of the API surface. |
| 3   | **A concurrent duplicate _branch_ request still gets a 409** rather than the same answer a duplicate _move_ gets. The move path waits for the first request and shares its result; the branch path does not. (SEC-007, MEDIUM, partially fixed.) | `worker/src/game/handler.ts` `handleBranch`               | The commit is already a compare-and-swap; only the in-flight wait is missing.                                                                            |
| 4   | **No size limit on the provider response body.** (SEC-009, LOW.)                                                                                                                                                                                 | `worker/src/providers/http.ts`                            | A provider returning gigabytes would be read into memory.                                                                                                |
| 5   | **The per-session budget is per game and is consumed by failed calls.** (SEC-005, MEDIUM, partially mitigated.)                                                                                                                                  | `worker/src/game/budget.ts`                               | The deployment-wide hourly cap closes the abuse vector that made this dangerous; the finer accounting is not done.                                       |
| 6   | **The web bundle is 1.55 MB** because Phaser is bundled whole.                                                                                                                                                                                   | `apps/web/vite.config.ts`                                 | Measured, not assumed. Code-splitting is the obvious fix.                                                                                                |
| 7   | **A failed opening provider call still spends budget** even though the game is rolled back.                                                                                                                                                      | `worker/src/game/handler.ts`                              | The orphaned-game leak is fixed; the budget charge is not refunded.                                                                                      |
| 8   | **`POST /api/game` still creates a Durable Object per request** even when the provider call is refused. The guard bounds the money, not the objects.                                                                                             | `worker/src/routes/game.ts`                               | A rate limiter on the create route is wanted before a wide public release.                                                                               |

### Person-blocked

| #   | blocker                                                                                                                                                                                 | who             | why                                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **`SPONSORED_INFERENCE_ENABLED` is off, so a public deployment refuses billable play** with `503 provider-not-configured` until an operator opts in.                                    | the operator    | This is the fix for the CRITICAL finding, and it is a product decision as much as a security one. Set it deliberately and choose `INFERENCE_HOURLY_BUDGET` to match. |
| 2   | **Clef and OpenAI Decisions have no credentials.** Their adapters pass contract-fixture tests only; the wire formats are unconfirmed against a live endpoint.                           | the operator    | Needs an account for each provider.                                                                                                                                  |
| 3   | **No deployment exists.** The release workflow is written and the GitHub environments (`staging`, `production`) with their secrets and the production approval rule are not configured. | the operator    | `docs/deployment/README.md` has the exact settings steps.                                                                                                            |
| 4   | **The inference guard is a single instance** — one point of failure and one throughput ceiling for the whole billable path.                                                             | design decision | It fails closed, so it is safe, but it would need sharding at scale.                                                                                                 |
| 5   | **`inFlight` can leak** if a Durable Object is evicted between reserve and release. The deployment then refuses billable calls — fail-closed, but wedged.                               | design decision | Needs a reservation ledger with a TTL sweep.                                                                                                                         |

---

## What is explicitly not to be done

| boundary                                                                                                                                                                        | set by                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The model may only ever return the **identifier** of one server-generated candidate. It never generates chess notation, and the applied move is the one the server _looked up_. | ADR-003; `worker/src/game/decision.ts`                                                                              |
| A provider selection outside the candidate set must **fail closed**. Never substitute another move and never report it as the model's decision.                                 | ADR-003; `packages/contracts/src/api.ts`                                                                            |
| The browser may never submit a legal-move list, a position, a provider or an upstream URL.                                                                                      | ADR-001; `packages/contracts/src/api.ts` (all schemas are `.strict()`)                                              |
| A visitor's credential is never persisted, logged, returned or written to telemetry. It is used for one call and discarded.                                                     | ADR-007; `worker/src/providers/credentials.ts`                                                                      |
| No generic provider proxy, no client-supplied upstream URL, no forwarded headers.                                                                                               | ADR-005; `worker/src/routes/`                                                                                       |
| The live provider suite is bounded by a hard six-call budget and is excluded from every release gate.                                                                           | `tests/live/jev.live.test.ts`; `vitest.config.ts`                                                                   |
| A bare `vitest run` must never spend money or take half an hour. `live` and `perft` are reached only by naming their own config.                                                | `vitest.config.ts` (fixed 2026-10-22, SEC-011)                                                                      |
| The deep perft run is a validation exercise, not a per-commit gate.                                                                                                             | `vitest.perft.config.ts`                                                                                            |
| An application-owned key must never reach the browser bundle.                                                                                                                   | `.github/workflows/ci.yml`; a `SECURITY.md` disclosure policy is still a Phase 3 deliverable and does not exist yet |
| Phase gates are not passed by redefinition. A phase is `ACCEPTED` only with recorded execution evidence.                                                                        | `.agent/STATE.md` §"Phase state machine"                                                                            |

---

## Reading routes

If you need X, read Y — not Z.

| you need                                    | read                                                                                                                                                                                                                                      |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What the API is, exactly                    | `packages/contracts/src/api.ts` — the whole file is the contract, and every schema is `.strict()`                                                                                                                                         |
| Why the system is shaped this way           | `.agent/DECISIONS.md` — ADR-001…009, each with its reason and consequences                                                                                                                                                                |
| Whether a phase actually passed             | `.agent/reviews/PHASE-1-REVIEW-PACKET.md` §2 — every command with its exit code                                                                                                                                                           |
| What is wrong with it, and how it was shown | `.agent/reviews/PHASE-1-SECURITY-REVIEW.md` — 12 findings with reproduction procedures and evidence                                                                                                                                       |
| The rules engine                            | `packages/chess-core/src/game.ts` (the wrapper), `packages/chess-core/src/moves.ts` (id to candidate), `packages/chess-core/src/status.ts` (terminal vs claimable)                                                                        |
| Where a move is actually applied            | `worker/src/game/handler.ts` — `handleMove`; then `worker/src/game/turn.ts` (`runModelTurn`) and `worker/src/game/decision.ts` (`resolveSelectedCandidate`)                                                                               |
| Where the rules are actually owned          | `worker/src/game/handler.ts` `handleMove` → `buildGame` → `packages/chess-core`; the browser's copy is for UX only                                                                                                                        |
| The provider wire formats                   | `worker/src/providers/{jev,clef,openai}.ts` and `worker/src/providers/fixtures/` — each provider's own shape, including OpenAI's array-shaped probabilities                                                                               |
| What stops the deployment spending money    | `worker/src/security/inference-guard.ts`, `worker/src/game/guard-client.ts`, `worker/src/game/handler.ts` `guardReservation`                                                                                                              |
| The session model, and why it is what it is | `worker/src/security/session-token.ts` (the header comment says why the identifier does not rotate)                                                                                                                                       |
| How the browser talks to the server         | `apps/web/src/api/client.ts` — every response validated against the contract before use                                                                                                                                                   |
| How to run it                               | `README.md` §Quick start; `scripts/dev.sh`, `scripts/e2e-server.sh`                                                                                                                                                                       |
| How to deploy it                            | `docs/deployment/README.md`, `docs/deployment/ENVIRONMENT.md`, `docs/deployment/ROLLBACK.md`                                                                                                                                              |
| **The actual text of everything, offline**  | **`jev_gambit_compendium-dump.txt`** — every project text file inlined, each behind a header with its SHA-256, size and date. This is the file to grep. It is git-ignored, so run `tools/compile_compendium.sh` first; see §Regenerating. |
| The file inventory this index cites         | `jev_gambit_compendium-inventory.json` — per file: size, mtime, SHA-256, category                                                                                                                                                         |
| What the previous sessions tried            | `AGENTLOG.md` at the project root — **untracked by convention**; it is in the dump's absence on purpose, and it is read directly                                                                                                          |

---

## Stale and superseded

Kept, dated, not deleted — a deleted status document is unrecoverable history.

| document                                                                                          | dated      | superseded by                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PLAN.md`                                                                                         | 2026-10-21 | The contract, the ADRs and the live API. Its "Jev 1.14" claim is wrong; its repository layout and UI mock-ups are a brief, not a spec. Retained as the original design intent.             |
| `.agent/STATE.md` §"Immediate next actions"                                                       | 2026-10-21 | `.agent/reviews/PHASE-1-REVIEW-PACKET.md` §6 — the Phase 2 plan. The STATE.md list still describes pre-Phase-1 work.                                                                       |
| The session-token wording in `packages/contracts/src/api.ts` and `worker/src/game/idempotency.ts` | 2026-10-22 | **Corrected in place** — both now describe the fixed session identifier. See §Recorded disagreements, item 2.                                                                              |
| `.agent/reviews/PHASE-1-SECURITY-REVIEW.md`                                                       | 2026-10-22 | **Kept as written.** Its findings are the record of what was found; the disposition of each is in the review packet §3. The reviewer's own decision (REJECTED) is historical, not current. |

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
`coverage/` and `playwright-report/` files; their digests churn on every test run. For
"what changed in the project content", diff the tracked subset:

```bash
cd /home/jl/jev_gambit && tools/compile_compendium.sh /dev/null 2>/dev/null; \
  git diff --stat -- $(git ls-files)
```

**If the inventory and this index disagree, the index is stale and must be rewritten
rather than patched.** Regenerate the dump first, then rewrite the affected rows with the
path and date each claim was read from.

---

_Every number in this index was read out of a command that was run on 2026-10-22 in this
session. Nothing here is typed from memory. The Git HEAD and commit count are the values
as they stood when the index was written; the commit that carries the index shifts them by
one, so read them from `git rev-parse HEAD` rather than from here._
