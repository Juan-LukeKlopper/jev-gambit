# `@jevs-gambit/chess-core`

The **rules layer** of Jev's Gambit: a thin, well-tested wrapper around
[`chess.js`](https://github.com/jhlywa/chess.js) that gives the rest of the
application a stable, typed and mostly immutable view of a chess game.

**This package contains no AI, evaluation, search or provider logic.** It
knows the rules of chess - legal moves, identifiers, history, repetition,
terminal states - and nothing else. `chess.js` does the rules; this package
owns the vocabulary the rest of the codebase speaks.

## Why it exists

The server is authoritative. A decision model may only choose among the moves
the server offers it, and the server must be able to prove that every offer
was legal, that a refusal left the game untouched, and that a branch can be
rebuilt from the line that produced it. That is what this package provides:

- a **stable move identifier** scheme (`e2e4`, `e7e8q`) that is unique within
  a position, matches `moveIdSchema` from `@jevs-gambit/contracts`, and can be
  used verbatim as a provider's option key;
- an **atomic move API**: a refused move leaves the position, the history and
  the status completely unchanged;
- a **complete history**, so that repetition can be adjudicated correctly and
  a PGN can be exported;
- **branch replay**: a line is stored, not a position, and `replayGame()`
  rebuilds it;
- a **status model** that separates automatic terminations from claimable
  draws, so the application never ends a game the rules do not end.

## Public API

```ts
import { createGame, replayGame, toLegalMove } from '@jevs-gambit/chess-core';
```

### `createGame(fen?: string): ChessGame`

Creates a game from a FEN (the standard position when omitted). Throws
`InvalidPositionError` when the FEN does not describe a legal position.

### `replayGame(startFen: string, moves: readonly ReplayMove[]): ChessGame`

Rebuilds a game by replaying a list of moves - this is how a branch is
reconstructed. Throws `ReplayError` when a move in the list is illegal;
nothing is ever silently skipped.

### `toLegalMove(verbose: VerboseMoveLike): LegalMove`

Converts a verbose engine move (as produced by `chess.js`) into the contract
shape. The `flags` field accepts either the single-character string used by
`chess.js@1` (`'k'`, `'e'`, `'p'`, ...) or an array of those characters; both
are normalised to the contract vocabulary (`K`, `Q`, `e`, `p`).

### `ChessGame`

| Member                                       | Meaning                                                     |
| -------------------------------------------- | ----------------------------------------------------------- |
| `fen: string`                                | The current position.                                       |
| `turn: Color`                                | The side to move.                                           |
| `isCheck: boolean`                           | Whether the side to move is in check.                       |
| `status: GameStatus`                         | Terminal state, automatic terminations and claimable draws. |
| `legalMoves(): LegalMove[]`                  | Every legal move. Empty once the game is over.              |
| `legalMoveIds(): string[]`                   | The identifiers of those moves.                             |
| `hasLegalMoveId(id): boolean`                | Whether an identifier is in the candidate set.              |
| `move(input): MoveOutcome`                   | Plays a move given in coordinates.                          |
| `moveById(id): MoveOutcome`                  | Plays a move given its identifier.                          |
| `history(): readonly PlayedMove[]`           | Every move played, oldest first.                            |
| `sanHistory(): readonly string[]`            | The SAN of those moves.                                     |
| `pgn(): string`                              | The line as Portable Game Notation.                         |
| `decisionState(recentLimit?): DecisionState` | The position as shown to a model.                           |
| `clone(): ChessGame`                         | An independent copy, history and repetition state included. |

### Move outcomes

`move()` and `moveById()` never throw and never apply an illegal move. They
return a `MoveOutcome`:

```ts
type MoveOutcome =
  | { readonly ok: true; readonly move: PlayedMove }
  | { readonly ok: false; readonly reason: MoveFailureReason };

type MoveFailureReason =
  | 'illegal-move' // not legal in this position
  | 'unknown-move' // the id matches no legal move
  | 'promotion-required' // a pawn reached the last rank with no promotion given
  | 'promotion-invalid'; // the promotion piece is not one of q/r/b/n
```

A promotion produces **four** distinct candidates - `e7e8q`, `e7e8r`,
`e7e8b`, `e7e8n` - so a model may under-promote.

### Status

Automatic terminations end the game by themselves and set `over: true`:

| Kind                     | Result                                                    |
| ------------------------ | --------------------------------------------------------- |
| `checkmate`              | the side that is mated loses; `termination.winner` is set |
| `stalemate`              | draw                                                      |
| `insufficient-material`  | draw                                                      |
| `seventy-five-move-rule` | draw                                                      |

Claimable draws are **not** automatic. Threefold repetition and the fifty
move rule are reported through `status.claimable` and never set `over`:

```ts
status.claimable.threefoldRepetition; // boolean
status.claimable.fiftyMoveRule; // boolean
```

Resignation, timeout and the other application-level endings are set by the
caller, not by this package. A game that is over offers **no** legal moves,
so the caller makes no provider request.

### Decision state

`decisionState(recentLimit = 8)` returns the object the server sends to a
provider. It conforms to `decisionStateSchema` in `@jevs-gambit/contracts`
and is validated against that schema in this package's tests. The castling
field is `KQkq`, or the empty string when a side has no rights.

## Errors

| Error                  | Thrown when                                                                 |
| ---------------------- | --------------------------------------------------------------------------- |
| `InvalidPositionError` | a FEN does not describe a legal position                                    |
| `InvalidMoveError`     | a move description cannot be represented as a legal move                    |
| `ReplayError`          | a move in a replayed line is illegal (`reason`, `index`, `move`, `failure`) |

All three extend `ChessCoreError`.

## Layout

| Module            | Responsibility                                                |
| ----------------- | ------------------------------------------------------------- |
| `src/game.ts`     | the `ChessGame` implementation, `createGame`, `replayGame`    |
| `src/moves.ts`    | identifiers, flag normalisation, engine → contract conversion |
| `src/status.ts`   | automatic terminations and claimable draws                    |
| `src/decision.ts` | the decision state handed to a provider                       |
| `src/pgn.ts`      | Portable Game Notation export                                 |
| `src/fen.ts`      | FEN field parsing                                             |
| `src/errors.ts`   | typed errors                                                  |
| `src/types.ts`    | the public types                                              |

## Tests

```
pnpm vitest run --project unit packages/chess-core
```

The suite includes a perft harness that drives the **public** API only
(`legalMoves()` and `moveById()`), asserting the published reference counts
for six standard positions at depth four. Because the public API is roughly a
thousand times slower than the engine's internal perft, that file takes about
25 minutes on a developer laptop rather than seconds; it carries explicit
per-test timeouts (an hour each; the heaviest position, kiwipete, takes about
fourteen minutes). It is the right file to move into a slower, separately
scheduled project if the default test run needs to stay quick.

## Rules notes

- The **fifty move rule** is claimable at 100 half-moves without a capture or
  a pawn move; the **seventy-five move rule** ends the game automatically at
  150 half-moves.
- **Repetition** is judged over the complete history, never a truncated
  window, and uses the engine's own position counting (same side to move,
  same pieces, same castling rights, same en passant availability).
- The engine omits the en passant target square from a FEN when no en passant
  capture is actually available, as the standard requires.
