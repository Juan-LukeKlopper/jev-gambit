# P2B-PROD-104 (part) — the resignation endpoint

**Recorded by:** orchestrator (independent verification of Agent B3's work)
**Date:** 2026-10-23

## Why this had to be built

The Phase 2 hard acceptance gate requires **"Restart and resign work"**, and
the master prompt says *"Every visible control must work"* and *"Do not add a
fake resign button"*. The contract already declared a `'resignation'`
termination kind (`packages/contracts/src/chess.ts:124`) and the browser
already knew how to word it (`apps/web/src/game/format.ts:38`) — but
**nothing produced one**. There was no route, no handler and no state.

The shape was **frozen** in `.agent/PHASE-2B-CONTRACT.md` §3.7 before either
side was written, so the frontend and the backend could be built in parallel:

```
POST /api/resign
body: { gameId, branchId, sessionToken }
200:  the gameStateResponseSchema shape, with
        status.over        = true
        status.result      = the opponent's colour
        status.termination = { kind: 'resignation', automatic: false, winner: <the opponent> }
```

## The implementation

- **Contract** — `packages/contracts/src/api.ts`: `resignRequestSchema`
  (`{ gameId, branchId, sessionToken }`, `.strict()`) and `ResignRequest`.
  **No contract-version change**: this is an additive route with a new
  *request* schema; no existing request or response shape changed, no field
  was retyped or removed, and no error code was added — so a client that
  knows fewer things than the server still reads everything it knew. The same
  rule the contract itself already states for the error-code additions.
- **State** — `worker/src/game/state.ts`: a `ResignationRecord`
  (`resignedBy`, `winner`, `recordedAt`) on the branch. Giving up is not a
  rule of chess, so the rules engine cannot know about it; the
  authoritative state carries it and `engine.ts:branchStatus(state, branch)`
  combines the engine's verdict with the record.
- **Handler** — `worker/src/game/handler.ts`: `/internal/resign` →
  `handleResign`; `handleMove` and `handleBranch` refuse a resigned branch
  with `game-over`; `handleState` reports the resignation.
- **Route** — `worker/src/routes/resign.ts` and `router.ts`:
  `'/api/resign': { POST: 'resign' }`, with the route pinned by
  `worker/src/routes/__tests__/router.test.ts`.

### Why the deployment's budget is untouched

`handleResign` calls **no provider**, never calls `reserveBudget` (which
only the move and create paths call) and never calls `reserveInference` (the
inference guard). It is one atomic store update plus one token mint. The
test asserts that **both** the guard's counters and `state.budget.used` did
not move.

### The token rotates, and the PGN stays correct

The token rotates exactly as a move's does (a re-minted token, same session
id). The browser's PGN export derives its result token from `status.result`,
so the file ends with the **winner's** token (`0-1`), never `1/2-1/2`. The
move history is untouched, because a resignation is not a move.

## Verification

### The tests — `worker/src/game/__tests__/resign.test.ts`, 10 tests

*resigning* — *ends the game with the opponent as the winner*; *rotates the
session token*; *leaves the move history and the PGN export correct*; *calls
no provider and spends no budget*; *leaves the game readable with the new
token*.

*refusing a resignation* — *refuses a body that does not match the
contract*; *refuses a token that belongs to another game*; *refuses a token
that belongs to another branch*; *refuses a game that is already over*;
*refuses a game the rules already ended*.

### The orchestrator's own check against the running server

```
create: 200 g_3795d9032cfc turn: white
resign: 200
  status: {"over": true, "result": "black", "termination": {"kind": "resignation", "automatic": false, "winner": "black"}, ...}
  token rotated: True
resign again (old token): 409 game-over
resign again (new token): 409 game-over
resign wrong game: 401 unauthorized
```

The human played White, so **Black wins** — the result and the winner are
both correct. The token rotated. A second resignation is refused with
`game-over`. A token for another game is refused with `unauthorized`.

## Known limitation

A resignation is not a move, so it does not appear in the move history and
the PGN's move list is unchanged — only its result token reflects it. That is
the standard PGN convention for a resignation.
