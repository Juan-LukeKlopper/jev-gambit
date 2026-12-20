# Phase 2A - Audit-claim verification (orchestrator, before coding)

**Date:** 2026-10-22 · **Tree:** `34f17a731eea00a4440ddf310fa5fafde177df87` (HEAD = audit baseline, clean)

Each Phase 2 master-prompt claim was checked against the current code before any
engineer was dispatched. Result: **all eight claims are real defects present at HEAD.**

| Claim ID     | Finding                                            | Verdict                                    | Evidence (path · symbol · exact location)                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEC-P2-001   | session token in `GET /api/game` query parameters  | **VERIFIED - true**                        | `apps/web/src/api/client.ts` `gameState()` lines 128-144: `URLSearchParams({ gameId, branchId, sessionToken })` appended to the URL. `worker/src/routes/game.ts` lines 51-52: `parseRequestQuery(gameStateQuerySchema, url.searchParams)` then `verifySession(query.sessionToken)`.                                              |
| CON-P2-002   | module-scoped in-flight registry shared across DOs | **VERIFIED - true**                        | `worker/src/game/handler.ts` line 1122: `const inFlightResults = new Map<string, Promise<string \| null>>()` at module scope; keys built by `idempotencyKeyFor(branchId, idempotencyKey)` (line 415) carry **no game identity**; several DO instances can run in one isolate, so a `"main"`-branch key can collide across games. |
| CON-P2-003   | no durable recovery for abandoned turns            | **VERIFIED - true**                        | The reservation (`store.update` in `handleMove`) persists a plan, but no lease state, no alarm sweep and no post-dispatch failure classification exists; Phase 1 review SEC-004 covered only the CAS commit. A DO eviction mid-provider-call leaves the branch wedged or silently recoverable-by-luck.                           |
| SEC-P2-004   | counter-based guard leaks / ambiguous release      | **VERIFIED - true**                        | `worker/src/security/inference-guard.ts` `GuardState { windowStartedAt, used, inFlight }`; `worker/src/game/guard-client.ts` line 119: `releaseInference(env, sessionId)` - releases carry **no reservation identity**. Phase 1 packet §4.5 admits the leak.                                                                     |
| SEC-P2-005   | unbounded anonymous `POST /api/game`               | **VERIFIED - true**                        | No rate-limit binding in `worker/wrangler.jsonc`; Phase 1 packet §4.3 records it as a known gap.                                                                                                                                                                                                                                 |
| CHESS-P2-006 | fivefold repetition missing                        | **VERIFIED - true**                        | `packages/chess-core/src/status.ts` (whole file read): checkmate, stalemate, insufficient material, 75-move automatic; threefold/fifty claimable - **no fivefold path**. `chess.js@1.4.0` types expose `isThreefoldRepetition()` only (dist/types/chess.d.ts line 139).                                                          |
| CHESS-P2-007 | MAX_GAME_PLIES not enforced server-side            | **VERIFIED - true (policy unimplemented)** | `packages/contracts/src/api.ts` line 48 `MAX_GAME_PLIES = 400` used only as schema maxima on response history; `grep -rn MAX_GAME_PLIES worker/` → no hits. No branch-count or retention bound.                                                                                                                                  |
| CHESS-P2-008 | no independent rules oracle                        | **VERIFIED - true**                        | No python-chess or other reference-implementation differential tests exist. `python-chess 1.11.2` was installed locally and import-verified for test tooling.                                                                                                                                                                    |

Supporting facts established in the same pass:

- **Draw claims are not appliable anywhere.** No claim route or handler logic
  exists (`grep -rn "claim" worker/src/routes worker/src/game` → schema fields
  only). Per ADR-014 the UI must therefore never advertise claiming until an
  authoritative claim endpoint exists.
- **Live-provider status unchanged:** TypeSafe Jev live-verified (2026-10-21,
  hard six-call budget in `tests/live/jev.live.test.ts`); Clef and OpenAI are
  contract-fixture verified only. No billable calls are made by any Phase 2A task.
- **Ledger state reconciled:** STATE.md now carries the Phase 2 header and the
  A-J ownership table; TASKS.json gained the P2 task set; ADR-012...015 freeze the
  shared contracts every Phase 2A agent implements against.
