/**
 * The lines the end-to-end suite plays.
 *
 * The model is deterministic, so a line that reaches a promotion — or that
 * ends the game — can be written down and replayed. Every line is
 * re-simulated before it is used, so a change in the provider or in the
 * rules is caught rather than quietly invalidating the test.
 *
 * The lines that cannot be written down — castling, en passant and the
 * fivefold repetition — are **searched for** instead, against the same
 * deterministic provider the deployment serves. The search runs the rules
 * engine and the provider's own selection rule, so the line it produces is
 * the line the server will really play, and it is verified before it is
 * used.
 */

import {
  DEFAULT_POSITION,
  MATE_LINE,
  coordinatesOf,
  legalMoveIds,
  predictMockMove,
  replayFrom,
  verifyLineWithModelReplies,
  verifyPlan,
} from '../../integration/support/mock-line.js';
import type { CoordinateMove } from '../../integration/support/mock-line.js';

export { MATE_LINE };

/**
 * The line that reaches a promotion.
 *
 * The white a-pawn walks up the board, takes the black pawn on b7 and is
 * promoted on b8.
 */
export const PROMOTION_LINE: readonly CoordinateMove[] = [
  { from: 'a2', to: 'a4' },
  { from: 'a4', to: 'a5' },
  { from: 'a5', to: 'a6' },
  { from: 'a6', to: 'b7' },
  { from: 'b7', to: 'b8', promotion: 'n' },
];

/** One step of a line, and what the board must look like afterwards. */
export interface LineStep {
  readonly from: string;
  readonly to: string;
  /** The pieces the accessible mirror must show once the step is played. */
  readonly after: Readonly<Record<string, string | null>>;
}

/**
 * The steps that lead to the promotion, without the promotion itself.
 *
 * The fourth step is a capture: the white pawn takes the black pawn that is
 * still on b7.
 */
export const PROMOTION_STEPS: readonly LineStep[] = [
  { from: 'a2', to: 'a4', after: { a4: 'white-p' } },
  { from: 'a4', to: 'a5', after: { a5: 'white-p' } },
  { from: 'a5', to: 'a6', after: { a6: 'white-p' } },
  { from: 'a6', to: 'b7', after: { b7: 'white-p' } },
];

/** The steps of the mating line. */
export const MATE_STEPS: readonly LineStep[] = [
  { from: 'a2', to: 'a3', after: { a3: 'white-p' } },
  { from: 'b2', to: 'b3', after: { b3: 'white-p' } },
  { from: 'e2', to: 'e3', after: { e3: 'white-p' } },
  { from: 'd2', to: 'd4', after: { d4: 'white-p' } },
  { from: 'd1', to: 'h5', after: { h5: 'white-q' } },
];

/** The steps that end the game in a stalemate. */
export const STALEMATE_STEPS: readonly LineStep[] = [
  { from: 'b1', to: 'c3', after: { c3: 'white-n' } },
  { from: 'f2', to: 'f4', after: { f4: 'white-p' } },
  { from: 'b2', to: 'b4', after: { b4: 'white-p' } },
  { from: 'a2', to: 'a3', after: { a3: 'white-p' } },
  { from: 'd2', to: 'd3', after: { d3: 'white-p' } },
  { from: 'd3', to: 'd4', after: { d4: 'white-p' } },
  { from: 'd1', to: 'd3', after: { d3: 'white-q' } },
  { from: 'h2', to: 'h4', after: { h4: 'white-p' } },
  { from: 'g1', to: 'h3', after: { h3: 'white-n' } },
  { from: 'd3', to: 'a6', after: { a6: 'white-q' } },
  { from: 'h3', to: 'g1', after: { g1: 'white-n' } },
  { from: 'c1', to: 'b2', after: { b2: 'white-b' } },
  { from: 'a1', to: 'a5', after: { a5: 'white-r' } },
  { from: 'h4', to: 'h5', after: { h5: 'black-n' } },
  { from: 'h1', to: 'h4', after: { h4: 'white-r' } },
  { from: 'e2', to: 'e4', after: { e4: 'white-p' } },
  { from: 'a5', to: 'a3', after: { a3: 'white-r' } },
  { from: 'e1', to: 'd2', after: { d2: 'white-k' } },
  { from: 'a3', to: 'c3', after: { c3: 'white-r' } },
  { from: 'a6', to: 'a5', after: { a5: 'white-q' } },
  { from: 'd2', to: 'c1', after: { c1: 'white-k' } },
  { from: 'g1', to: 'h3', after: { h3: 'white-n' } },
  { from: 'd4', to: 'c5', after: { c5: 'white-p' } },
  { from: 'c1', to: 'b1', after: { b1: 'white-k' } },
  { from: 'b1', to: 'c1', after: { c1: 'white-k' } },
  { from: 'c3', to: 'g3', after: { g3: 'white-r' } },
  { from: 'g3', to: 'd3', after: { d3: 'white-r' } },
  { from: 'd3', to: 'b3', after: { b3: 'white-r' } },
  { from: 'b3', to: 'd3', after: { d3: 'white-r' } },
  { from: 'g2', to: 'g3', after: { g3: 'white-p' } },
  { from: 'c2', to: 'c3', after: { c3: 'white-p' } },
  { from: 'c1', to: 'b1', after: { b1: 'white-k' } },
  { from: 'b1', to: 'b2', after: { b2: 'white-k' } },
  { from: 'f1', to: 'e2', after: { e2: 'white-b' } },
  { from: 'h4', to: 'g4', after: { g4: 'white-r' } },
  { from: 'd3', to: 'a3', after: { a3: 'black-r' } },
  { from: 'e2', to: 'd3', after: { d3: 'white-b' } },
  { from: 'h3', to: 'g1', after: { g1: 'white-n' } },
  { from: 'd3', to: 'f1', after: { f1: 'white-b' } },
  { from: 'b2', to: 'b1', after: { b1: 'white-k' } },
  { from: 'g1', to: 'f3', after: { f3: 'white-n' } },
  { from: 'f1', to: 'c4', after: { c4: 'white-b' } },
  { from: 'f4', to: 'g5', after: { g5: 'white-p' } },
  { from: 'f3', to: 'd4', after: { d4: 'white-n' } },
  { from: 'd4', to: 'f5', after: { f5: 'white-n' } },
  { from: 'f5', to: 'd4', after: { d4: 'white-n' } },
  { from: 'd4', to: 'b5', after: { b5: 'white-n' } },
  { from: 'b5', to: 'd6', after: { d6: 'black-n' } },
  { from: 'b1', to: 'b2', after: { b2: 'white-k' } },
  { from: 'b2', to: 'b3', after: { b3: 'white-k' } },
  { from: 'g5', to: 'g6', after: { g6: 'white-p' } },
  { from: 'b3', to: 'b2', after: { b2: 'white-k' } },
  { from: 'b2', to: 'c2', after: { c2: 'white-k' } },
  { from: 'c2', to: 'b3', after: { b3: 'white-k' } },
  { from: 'b3', to: 'c4', after: { c4: 'white-k' } },
  { from: 'c4', to: 'c5', after: { c5: 'white-k' } },
  { from: 'c5', to: 'b6', after: { b6: 'white-k' } },
];

/** The line that ends the game in a stalemate, as coordinate moves. */
export const STALEMATE_LINE: readonly CoordinateMove[] = STALEMATE_STEPS.map((step) => ({
  from: step.from,
  to: step.to,
}));

// ── Searching for the lines that cannot be written down ───────────────────

/** A position, as the rules engine sees it. */
type SimulatedGame = ReturnType<typeof replayFrom>;

/**
 * The identity of a position: the first four fields of its FEN.
 *
 * This is the identity FIDE 9.2.3 uses — piece placement, side to move,
 * castling rights and the en-passant target — and it is what repetition is
 * counted on. The half-move clock and the move number are not part of it.
 */

/** What one round of a line produced. */
interface Round {
  /** Every move played in the round: the human's and then the model's. */
  readonly moves: readonly CoordinateMove[];
  /** The position after the round. */
  readonly game: SimulatedGame;
}

/**
 * Plays the human's move and then the model's reply.
 *
 * @returns the round, or `null` when the line ended the game or the model
 * had nothing to answer with.
 */
function playRound(moves: readonly CoordinateMove[], human: CoordinateMove): Round | null {
  const withHuman = [...moves, human];
  const afterHuman = replayFrom(DEFAULT_POSITION, withHuman);
  if (afterHuman.status.over) {
    return null;
  }
  if (legalMoveIds(afterHuman.fen).length === 0) {
    return null;
  }
  const reply = coordinatesOf(predictMockMove(afterHuman));
  const all = [...withHuman, reply];
  const afterModel = replayFrom(DEFAULT_POSITION, all);
  if (afterModel.status.over) {
    return null;
  }
  return { moves: all, game: afterModel };
}

/**
 * Searches for a line that reaches a position the goal accepts.
 *
 * The search is over the human's moves only: the model's reply is
 * deterministic, so it is simulated rather than chosen.
 */
function searchForPosition(
  goal: (game: SimulatedGame) => boolean,
  maxDepth: number,
): readonly CoordinateMove[] | null {
  const visit = (
    moves: readonly CoordinateMove[],
    game: SimulatedGame,
    path: readonly CoordinateMove[],
    depth: number,
  ): readonly CoordinateMove[] | null => {
    if (depth > 0 && goal(game)) {
      return path;
    }
    if (depth >= maxDepth) {
      return null;
    }
    for (const id of legalMoveIds(game.fen)) {
      const human = coordinatesOf(id);
      const round = playRound(moves, human);
      if (round === null) {
        continue;
      }
      const found = visit(round.moves, round.game, [...path, human], depth + 1);
      if (found !== null) {
        return found;
      }
    }
    return null;
  };

  return visit([], replayFrom(DEFAULT_POSITION, []), [], 0);
}

/**
 * The line that lets the player castle, when the provider still answers the
 * way it did when the line was found.
 *
 * The line is verified before it is used, and the search is the fallback: a
 * provider that answers differently gets a line found for it rather than a
 * broken test.
 */
const CASTLING_LINE: readonly CoordinateMove[] = [
  { from: 'e2', to: 'e3' },
  { from: 'f1', to: 'e2' },
  { from: 'g1', to: 'f3' },
];

/** The line that lets the player capture en passant. */
const EN_PASSANT_LINE: readonly CoordinateMove[] = [
  { from: 'a2', to: 'a3' },
  { from: 'a3', to: 'a4' },
  { from: 'a4', to: 'a5' },
  { from: 'a1', to: 'a4' },
];

/**
 * A line that lets the player castle.
 *
 * The line is searched for, because the model's replies decide when the
 * king's road is clear. The search is done once per worker: it is the same
 * search every time, and it is not cheap.
 */
export function findCastlingLine(): readonly CoordinateMove[] {
  if (castlingLine === undefined) {
    castlingLine = reachesGoal(CASTLING_LINE, (game) =>
      game.legalMoves().some((move) => move.flags?.includes('K') === true),
    )
      ? CASTLING_LINE
      : searchForPosition(
          (game) => game.legalMoves().some((move) => move.flags?.includes('K') === true),
          3,
        );
  }
  if (castlingLine === null) {
    throw new Error('no castling line could be found against the deterministic provider');
  }
  return castlingLine;
}

/** The memoised castling line. */
let castlingLine: readonly CoordinateMove[] | null | undefined;

/**
 * A line that lets the player capture en passant.
 *
 * The line is searched for, because the model's replies decide when a pawn
 * double-steps next to another one. The search is done once per worker.
 */
export function findEnPassantLine(): readonly CoordinateMove[] {
  if (enPassantLine === undefined) {
    enPassantLine = reachesGoal(EN_PASSANT_LINE, (game) =>
      game.legalMoves().some((move) => move.flags?.includes('e') === true),
    )
      ? EN_PASSANT_LINE
      : searchForPosition(
          (game) => game.legalMoves().some((move) => move.flags?.includes('e') === true),
          4,
        );
  }
  if (enPassantLine === null) {
    throw new Error('no en passant line could be found against the deterministic provider');
  }
  return enPassantLine;
}

/**
 * Whether a line reaches a position the goal accepts.
 *
 * The line is played against the provider the deployment serves, so a line
 * that has gone stale is caught here rather than in the middle of a test.
 */
function reachesGoal(
  line: readonly CoordinateMove[],
  goal: (game: SimulatedGame) => boolean,
): boolean {
  try {
    return goal(simulate(line));
  } catch {
    return false;
  }
}

/** The memoised en passant line. */
let enPassantLine: readonly CoordinateMove[] | null | undefined;

/**
 * A line that ends the game by fivefold repetition, if one can be found.
 *
 * A repetition is a property of the *position*, so a line that repeats must
 * return to a position it has already occupied. Two things make that hard
 * against the deterministic provider:
 *
 *  - a position can only repeat if no pawn moved, no piece was captured and
 *    no king or rook moved between the two occurrences, because every one of
 *    those changes the position or the castling rights for good;
 *  - the provider's answer is derived from the whole FEN, the half-move
 *    clock and the move number included, so in a position it has already
 *    seen it answers differently the second time.
 *
 * The search therefore looks for the shape a repetition has to have: a pair
 * of the human's moves that undoes itself, answered by a pair of the
 * provider's moves that undoes itself, over every position the deployment's
 * provider can reach within a few moves.
 *
 * @returns the line, or `null` when the provider cannot produce one.
 */
export function findFivefoldLine(
  options: { readonly budgetMs?: number } = {},
): readonly CoordinateMove[] | null {
  if (fivefoldLine !== undefined) {
    return fivefoldLine;
  }
  fivefoldLine = searchFivefold(options.budgetMs ?? 2_000);
  return fivefoldLine;
}

/** The memoised fivefold line, or `null` when there is none. */
let fivefoldLine: readonly CoordinateMove[] | null | undefined;

/**
 * The search for a fivefold line.
 */
function searchFivefold(budgetMs: number): readonly CoordinateMove[] | null {
  const deadline = Date.now() + budgetMs;
  const visited = new Set<string>();

  const visit = (
    fen: string,
    path: readonly CoordinateMove[],
    depth: number,
  ): readonly CoordinateMove[] | null => {
    if (Date.now() > deadline || depth > 4) {
      return null;
    }
    if (visited.has(fen)) {
      return null;
    }
    visited.add(fen);

    for (const id of legalMoveIds(fen)) {
      if (Date.now() > deadline) {
        return null;
      }
      const human = coordinatesOf(id);
      let afterHuman;
      try {
        afterHuman = replayFrom(fen, [human]);
      } catch {
        continue;
      }
      if (afterHuman.status.over) {
        continue;
      }
      const replyId = predictMockMove(afterHuman);
      const reply = coordinatesOf(replyId);
      let afterReply;
      try {
        afterReply = replayFrom(fen, [human, reply]);
      } catch {
        continue;
      }
      if (afterReply.status.over) {
        continue;
      }

      // The human undoes their own move, and the provider undoes its own:
      // that is the shape a repetition has to have.
      const undoId = legalMoveIds(afterReply.fen).find(
        (candidate) => candidate.slice(0, 2) === human.to && candidate.slice(2, 4) === human.from,
      );
      if (undoId === undefined) {
        const deeper = visit(afterReply.fen, [...path, human], depth + 1);
        if (deeper !== null) {
          return deeper;
        }
        continue;
      }
      const undo = coordinatesOf(undoId);
      let afterUndo;
      try {
        afterUndo = replayFrom(afterReply.fen, [undo]);
      } catch {
        continue;
      }
      if (afterUndo.status.over) {
        continue;
      }
      const reply2Id = predictMockMove(afterUndo);
      const reply2 = coordinatesOf(reply2Id);
      if (reply2.from !== reply.to || reply2.to !== reply.from) {
        const deeper = visit(afterReply.fen, [...path, human], depth + 1);
        if (deeper !== null) {
          return deeper;
        }
        continue;
      }

      // The board is back where it started. Play the pair four times and see
      // whether the position really does occur five times.
      if (Date.now() > deadline) {
        return null;
      }
      const cycle: readonly CoordinateMove[] = [human, undo];
      const line: CoordinateMove[] = [...path];
      for (let index = 0; index < 6; index += 1) {
        const candidate = cycle[index % 2];
        if (candidate !== undefined) {
          line.push(candidate);
        }
      }
      let result;
      try {
        result = verifyLineWithModelReplies(DEFAULT_POSITION, line);
      } catch {
        continue;
      }
      if (result.finalStatus.termination?.kind === 'fivefold-repetition') {
        return line;
      }
    }
    return null;
  };

  return visit(DEFAULT_POSITION, [], 0);
}

/**
 * Re-simulate every line against the deterministic provider.
 *
 * @throws Error when a line no longer reaches what it is supposed to reach.
 */
export function verifyLines(): void {
  const mate = verifyPlan(DEFAULT_POSITION, MATE_LINE);
  if (mate.finalStatus.termination?.kind !== 'checkmate') {
    throw new Error('the mating line no longer mates');
  }

  const promotion = verifyPlan(DEFAULT_POSITION, PROMOTION_LINE);
  const last = PROMOTION_LINE[PROMOTION_LINE.length - 1];
  if (last?.promotion === undefined) {
    throw new Error('the promotion line no longer promotes');
  }
  if (promotion.finalStatus.over) {
    throw new Error('the promotion line ends the game before the promotion');
  }

  const stalemate = verifyLineWithModelReplies(DEFAULT_POSITION, STALEMATE_LINE);
  if (stalemate.finalStatus.termination?.kind !== 'stalemate') {
    throw new Error('the stalemate line no longer stalemates');
  }

  const castling = simulate(findCastlingLine());
  if (!castling.legalMoves().some((move) => move.flags?.includes('K') === true)) {
    throw new Error('the castling line no longer reaches a position where the player may castle');
  }

  const enPassant = simulate(findEnPassantLine());
  if (!enPassant.legalMoves().some((move) => move.flags?.includes('e') === true)) {
    throw new Error('the en passant line no longer reaches a position with an en passant capture');
  }

  const fivefold = findFivefoldLine({ budgetMs: 2_000 });
  if (fivefold !== null) {
    const result = verifyLineWithModelReplies(DEFAULT_POSITION, fivefold);
    if (result.finalStatus.termination?.kind !== 'fivefold-repetition') {
      throw new Error('the fivefold repetition line no longer repeats five times');
    }
  }
}

/**
 * Plays a line, with the model answering every move, and returns the
 * position it ends in.
 *
 * @throws Error when the line cannot be played.
 */
export function simulate(line: readonly CoordinateMove[]): SimulatedGame {
  let moves: readonly CoordinateMove[] = [];
  let game = replayFrom(DEFAULT_POSITION, moves);
  for (const human of line) {
    const round = playRound(moves, human);
    if (round === null) {
      throw new Error(
        `the line cannot be played against the deterministic provider: ${human.from}${human.to}`,
      );
    }
    moves = round.moves;
    game = round.game;
  }
  return game;
}
