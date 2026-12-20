# P2-CHESS-006 - Complete chess adjudication: fivefold repetition, claim semantics

**Recorded by:** orchestrator (independent verification of Agent A's work)
**Date:** 2026-10-22
**Ledger state at recording:** implementation present, independently verified, tests present and passing.

## What was implemented

Fivefold repetition now terminates the game automatically (FIDE 9.6b), with
position identity = board placement + side to move + castling rights +
en-passant target square, counted **branch-locally**.

| Concern                                   | Location                                      | Symbol                                                           |
| ----------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| Occurrence counting                       | `packages/chess-core/src/repetition.ts:20-23` | `THREEFOLD_REPETITION_PLY`, `FIVEFOLD_REPETITION_PLY`            |
| Position identity                         | `packages/chess-core/src/repetition.ts:32-49` | `positionIdentity`                                               |
| Automatic fivefold termination            | `packages/chess-core/src/status.ts:88-96`     | `termination.kind: 'fivefold-repetition'`, `automatic: true`     |
| Branch-local ledger                       | `packages/chess-core/src/game.ts:26, 69, 245` | `this.repetitions.add(this.chess.fen())` after each applied move |
| Terminal state short-circuits legal moves | `packages/chess-core/src/game.ts:129-137`     | `isAutomaticallyOver` → `legalMoves()` returns `[]`              |
| Contract union                            | `packages/contracts/src/chess.ts:116-130`     | `terminationKindSchema` includes `'fivefold-repetition'`         |

### Preserved semantics (verified, not assumed)

- **Checkmate precedence** - `status.ts:50-58`, evaluated before every other end.
- **Stalemate / insufficient material** - `status.ts:60-76`.
- **Seventy-five-move automatic termination** - `status.ts:78-86`, evaluated
  before fivefold, per FIDE 9.6a (75-move wins when both fire on the same
  position).
- **Threefold claimability** - `status.ts:101`.
- **Fifty-move claimability** - `status.ts:102`.

### En-passant identity correctness

`chess.js@1.4.0` prints the en-passant square only when the capture is
actually available (`node_modules/chess.js/dist/cjs/chess.js:1930-1968`),
matching FIDE 9.2.3 and python-chess `has_legal_en_passant()`. An unplayable
en-passant target therefore does not split the identity.

## Draw claiming - audited, deliberately not implemented

The Phase 2 master prompt says: "Do not advertise claim support unless the
API can apply the claim authoritatively."

**Audit result: the API cannot apply a claim.** The route table
(`worker/src/routes/router.ts:16-22`) has exactly six routes -
`/api/health`, `/api/providers`, `/api/game` (POST+GET), `/api/move`,
`/api/branch` - and none of them claims a draw. There is no `/api/claim`
route, no claim handler, and no claim request type in the contract. A
repository-wide search for `api/claim|claimDraw|drawClaim` returns no hits
outside the advisory `claimable` flags.

Therefore, per **ADR-014**, claimable draws are **reported but not
appliable**. The flags are advisory only
(`packages/chess-core/src/status.ts:9-12`: "Claimable draws ... are reported but
never end the game on their own"). The browser stores them
(`apps/web/src/state/store.ts:78`) and **must not render a claim control**.
This is a public-release limitation, recorded in the Phase 2 review packet.

## Verification

### Focused test run

```
$ npx vitest run --project unit packages/chess-core/tests/fivefold.test.ts
 Test Files  1 passed (1)
      Tests  14 passed (14)
   Duration  596ms
```

Exit status 0. The 14 tests cover, by name:

- does not end the game before the fifth occurrence
- ends the game automatically at the fifth occurrence
- offers no moves once the fifth occurrence ends the game
- counts occurrences across a rising half-move clock
- exports the draw with its result headers intact
- ends only the branch whose own history holds the fifth occurrence
- a sibling that forked off after four occurrences stays open
- separates an unchanged placement with changed castling rights
- ends a rights-reduced line by its own fifth occurrence
- does not let an unplayable en passant target split the identity (FIDE 9.2.3)
- does not let a playable en passant target merge identities (FIDE 9.2.3)
- declares the kind in the contract union
- seventy-five moves wins when both rules fire on the same position
- fivefold wins when only the repetition threshold is reached

### Independent read-only verification

A separate read-only verification agent re-derived each claim from the
working-tree source (not from test names or comments) and returned
**VERIFIED-FIXED** for CHESS-P2-006 with the file/symbol/line evidence
reproduced in the table above.

### Full gate state at the time of this record

| Gate                    | Result                                                                    |
| ----------------------- | ------------------------------------------------------------------------- |
| `pnpm format:check`     | pass (after a mechanical Prettier fix to `scripts/oracle/oracle.test.ts`) |
| `pnpm lint`             | pass                                                                      |
| `pnpm typecheck`        | pass                                                                      |
| `pnpm build`            | pass                                                                      |
| `pnpm test:unit`        | 33 files, 342 tests passed                                                |
| `pnpm test:integration` | 9 files, 35 tests passed                                                  |
| `pnpm test:security`    | 16 files, 60 tests passed                                                 |

## Known limitations

1. Draw claims cannot be applied (no endpoint). A threefold- or fifty-move
   claimable position continues until an automatic end.
2. The differential oracle (P2-CHESS-008) covers the repetition facts; see
   that evidence file for the two gaps recorded there.
