# P2-CHESS-007 — Game lifecycle bounds — **EVIDENCE GAP: implementation present, tests missing**

**Recorded by:** orchestrator
**Date:** 2026-10-22
**Ledger state at recording:** implementation present and independently verified; **the required tests did not exist.** A corrective slice (Agent B2) was dispatched on 2026-10-22 to write them.

## Why this file exists

`.agent/TASKS.json` marked `P2-CHESS-007` as `TESTED` and pointed at this
file, but the file did not exist and **no test exercised any part of the
feature**. The orchestrator's verification pass found this by searching every
`*.test.ts` in the repository:

```
$ grep -rn "plyCapError\|branchCapError\|game-length-limit\|branch-limit\|pruneDecisions\|pruneIdempotency\|exceedsPlyCap\|wouldExceedBranchCap" --include=*.test.ts .
(no matches)
```

The master prompt forbids test-result fabrication and requires that all
changes carry appropriate tests. The status claim was therefore corrected in
`TASKS.json` from `TESTED` to `IMPLEMENTED` until the corrective slice
lands.

## What was implemented (independently verified)

| Concern                      | Location                                    | Symbol                                                                                                                                                |
| ---------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ply cap policy               | `worker/src/game/limits.ts:83-94`           | `plyAfterTurn` (+1 if the turn finished, else +2)                                                                                                     |
| Ply cap refusal              | `worker/src/game/handler.ts:642-644`        | `if (exceedsPlyCap(branch.moves.length, finished)) throw plyCapError(...)` — **inside the store transaction**, so nothing is written                  |
| Branch cap                   | `worker/src/game/limits.ts:44, 107-109`     | `MAX_GAME_BRANCHES = 12`, `wouldExceedBranchCap`; enforced at `handler.ts:1122-1127`                                                                  |
| Decision-record retention    | `worker/src/game/limits.ts:67, 268-306`     | `MAX_DECISION_RECORDS = 256`, `pruneDecisions`; applied at `handler.ts:944-952` and `:397-400`                                                        |
| Idempotency-record retention | `worker/src/game/limits.ts:50, 59, 150-200` | `MAX_COMPLETED_IDEMPOTENCY_RECORDS = 128`, `COMPLETED_IDEMPOTENCY_TTL_MS = 24h`, `pruneIdempotency`; applied at `handler.ts:953-964` and `:1310-1316` |
| Expired-game cleanup         | `worker/src/game/limits.ts:355`             | TTL sweep (`GAME_TTL_HOURS`), armed as a Durable Object alarm                                                                                         |
| Contract bound               | `packages/contracts/src/api.ts:48`          | `MAX_GAME_PLIES = 400` (unchanged value, now enforced rather than merely declared)                                                                    |

The refusal is a **real refusal**, not a fabricated chess termination: the
store transaction aborts on the throw (`worker/src/game/store.ts:119-130` for
the Durable Object store, `:77-87` for the in-memory store — neither assigns
state when the callback throws).

The independent read-only verification agent returned **VERIFIED-FIXED** for
CHESS-P2-007 on implementation, with the caveat "with a contract gap",
recorded separately below.

## Contract gap found by the verification pass — `P2-REM-002`

The refusal codes `'game-length-limit'` and `'branch-limit'`
(`worker/src/game/errors.ts:106-107`) are **not** members of the contract's
`errorCodeSchema` (`packages/contracts/src/api.ts:280-297`). The response
body therefore does not validate against `errorResponseSchema`, and the
browser degrades to a generic message instead of telling the player that the
game reached its supported length. The server file itself carries the
admission at `worker/src/game/errors.ts:94-105`:

> "until then these two values ride through the ErrorCode-typed field as
> plain strings"

A corrective slice (Agent C, dispatched 2026-10-22) is adding the missing
codes to the contract and making the TypeScript type actually prevent an
unlisted code from being emitted.

## Acceptance criteria — status at the time of this record

| Acceptance criterion                                                                                             | Implementation | Test                   |
| ---------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------- |
| Server enforces `MAX_GAME_PLIES` before committing an unrepresentable move; clear 409, never a fake chess result | verified       | **MISSING** — Agent B2 |
| Bounded branches per game (409 at the limit)                                                                     | verified       | **MISSING** — Agent B2 |
| Bounded decision-record and idempotency-record retention with documented compaction                              | verified       | **MISSING** — Agent B2 |
| Expired-game cleanup policy documented and implemented                                                           | verified       | **MISSING** — Agent B2 |
| PGN and position history correct throughout supported gameplay                                                   | —              | **MISSING** — Agent B2 |

**This task does not pass its gate until the MISSING column is filled.**

## What must happen before the Phase 2A gate closes

1. Agent B2 delivers `worker/src/game/__tests__/limits.test.ts` covering each
   acceptance criterion above, including the "refused before the write"
   property (the branch's move list must be unchanged after the refusal).
2. `pnpm test:unit` passes with those tests included.
3. Agent C closes `P2-REM-002`.
4. `TASKS.json` moves this task from `IMPLEMENTED` back to `TESTED`, and this
   file is updated with the observed output.
