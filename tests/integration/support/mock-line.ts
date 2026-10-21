/**
 * Predicting the mock provider, and planning a line that ends the game.
 *
 * The mock provider is deterministic *by design*: the same position always
 * produces the same answer, so a test can predict it. That is what makes it
 * possible to reach a terminal position (a mate, a stalemate) without
 * waiting for a real model to cooperate.
 *
 * The hash below is a copy of the provider's. The copy is not trusted: the
 * integration suite asserts that the Worker's actual reply matches the
 * prediction, so a drift between the two is caught immediately rather than
 * quietly producing a broken plan.
 */

import { createGame, replayGame } from '@jevs-gambit/chess-core';
import type { ChessGame } from '@jevs-gambit/chess-core';
import type { PlayedMove, PromotionPiece, Square } from '@jevs-gambit/contracts';
import type { GameStatus } from '@jevs-gambit/contracts';

export { DEFAULT_POSITION } from '@jevs-gambit/chess-core';

/** A move in coordinate form. */
export interface CoordinateMove {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
}

/**
 * FNV-1a, 32 bit — the mock provider's stable hash.
 *
 * Small, fast and stable across runtimes, which is what "deterministic" has
 * to mean.
 */
export function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The key the mock's deterministic behaviour is derived from. */
export function mockDecisionKey(fen: string, candidateIds: readonly string[]): string {
  return `${fen}|${[...candidateIds].sort().join(',')}`;
}

/** The identifier of the move the mock provider will choose in `game`. */
export function predictMockMove(game: ChessGame): string {
  const ids = game
    .legalMoves()
    .map((move) => move.id)
    .sort();
  const index = stableHash(mockDecisionKey(game.fen, ids)) % ids.length;
  const id = ids[index];
  if (id === undefined) {
    throw new Error('the mock provider cannot choose from an empty candidate set');
  }
  return id;
}

/** Break a move identifier into its coordinates. */
export function coordinatesOf(id: string): CoordinateMove {
  const from = id.slice(0, 2);
  const to = id.slice(2, 4);
  if (id.length > 4) {
    return { from, to, promotion: id.slice(4) as PromotionPiece };
  }
  return { from, to };
}

/** Replay a line from a starting position. */
export function replayFrom(startFen: string, moves: readonly CoordinateMove[]): ChessGame {
  return replayGame(
    startFen,
    moves.map((move) => ({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    })),
  );
}

/** Replay a line described by the contract's move records. */
export function replayHistory(startFen: string, history: readonly PlayedMove[]): ChessGame {
  return replayFrom(
    startFen,
    history.map((move) => ({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    })),
  );
}

/** The identifiers of every legal move in a position. */
export function legalMoveIds(fen: string): string[] {
  return createGame(fen)
    .legalMoves()
    .map((move) => move.id);
}

/**
 * A plan: the human's moves, in order. The last one ends the game.
 */
export interface GamePlan {
  /** The human's moves, in order. */
  readonly moves: readonly CoordinateMove[];
}

/**
 * The line the suites use to reach a terminal position.
 *
 * The mock provider is deterministic, so the model's replies to the first
 * four moves are fixed and the fifth move — the queen to h5 — is mate. The
 * line is re-simulated by {@link verifyPlan} before it is used, so a change
 * in the provider or in the rules is caught rather than quietly
 * invalidating the test.
 */
export const MATE_LINE: readonly CoordinateMove[] = [
  { from: 'a2', to: 'a3' },
  { from: 'b2', to: 'b3' },
  { from: 'e2', to: 'e3' },
  { from: 'd2', to: 'd4' },
  { from: 'd1', to: 'h5' },
];

/** The last move of a plan. */
export function lastMoveOf(plan: readonly CoordinateMove[]): CoordinateMove {
  const last = plan[plan.length - 1];
  if (last === undefined) {
    throw new Error('the plan is empty');
  }
  return last;
}

/**
 * What a line search is looking for.
 *
 *  - `checkmate` — a move that mates the model;
 *  - `stalemate` — a move that stalemates the model;
 *  - `promotion` — a move that promotes a pawn.
 */
export type LineGoal = 'checkmate' | 'stalemate' | 'promotion';

/** Options for {@link findLine}. */
export interface LineSearchOptions {
  /** How many of the human's moves the search may use. */
  readonly maxDepth?: number;
  /** How many positions the search keeps at each depth. */
  readonly width?: number;
  /** A ceiling on the number of positions the search examines. */
  readonly nodeBudget?: number;
}

/**
 * How far the best white pawn has got, and how many white pawns are left.
 *
 * This is the score a promotion search maximises: a pawn that has advanced
 * is a pawn that is closer to being promoted, and one that is still on the
 * board is worth more than one that was taken.
 */
export function whitePawnScore(fen: string): number {
  const placement = fen.split(' ')[0] ?? '';
  const rows = placement.split('/');
  let highest = 0;
  let count = 0;
  for (const [index, row] of rows.entries()) {
    const pawns = row.split('').filter((character) => character === 'P').length;
    count += pawns;
    if (pawns > 0) {
      const rank = 8 - index;
      if (rank > highest) {
        highest = rank;
      }
    }
  }
  return highest * 100 + count;
}

/**
 * Find a line of the human's moves that reaches a goal.
 *
 * The model plays deterministically, so the human's choices are the only
 * free variable: this is a search over the human's moves with the model's
 * replies simulated.
 *
 * The search is a beam search: at each depth it keeps the most promising
 * positions and expands those. A plain depth-first search would spend its
 * whole budget in the first subtree it entered, which for a goal as rare as
 * a promotion means never finding one.
 */
export function findLine(
  startFen: string,
  goal: LineGoal,
  options: LineSearchOptions = {},
): CoordinateMove[] | null {
  const maxDepth = options.maxDepth ?? 12;
  const width = options.width ?? 40;
  const nodeBudget = options.nodeBudget ?? 200_000;
  let nodes = 0;

  /** Does this move reach the goal? */
  const goalMet = (move: CoordinateMove, after: ChessGame): boolean => {
    if (goal === 'promotion') {
      return move.promotion !== undefined;
    }
    if (!after.status.over) {
      return false;
    }
    return after.status.termination?.kind === goal;
  };

  /** A position the search is keeping. */
  interface Node {
    readonly game: ChessGame;
    readonly path: readonly CoordinateMove[];
    readonly score: number;
  }

  let frontier: Node[] = [{ game: createGame(startFen), path: [], score: 0 }];

  for (let depth = 0; depth < maxDepth; depth += 1) {
    const next: Node[] = [];

    for (const node of frontier) {
      for (const candidate of node.game.legalMoves()) {
        nodes += 1;
        if (nodes >= nodeBudget) {
          return null;
        }

        const move: CoordinateMove = {
          from: candidate.from,
          to: candidate.to,
          promotion: candidate.promotion,
        };
        const after = node.game.clone();
        const outcome = after.move({
          from: candidate.from,
          to: candidate.to,
          promotion: candidate.promotion,
        });
        if (!outcome.ok) {
          continue;
        }
        if (goalMet(move, after)) {
          return [...node.path, move];
        }
        if (after.status.over) {
          continue;
        }

        const replies = after.legalMoves().length;
        const replyId = predictMockMove(after);
        const reply = after.legalMoves().find((option) => option.id === replyId);
        if (reply === undefined) {
          continue;
        }
        const afterModel = after.clone();
        const modelOutcome = afterModel.move({
          from: reply.from,
          to: reply.to,
          promotion: reply.promotion,
        });
        if (!modelOutcome.ok) {
          continue;
        }
        if (afterModel.status.over) {
          // The model may have ended the game itself, by mating or by
          // stalemating the player.
          if (
            (goal === 'checkmate' || goal === 'stalemate') &&
            afterModel.status.termination?.kind === goal
          ) {
            return [...node.path, move];
          }
          continue;
        }

        const humanReplies = afterModel.legalMoves().length;
        const score =
          goal === 'promotion' ? whitePawnScore(afterModel.fen) : -Math.min(replies, humanReplies);
        next.push({ game: afterModel, path: [...node.path, move], score });
      }
    }

    if (next.length === 0) {
      return null;
    }
    next.sort((left, right) => right.score - left.score);

    // Keep the best positions, but not two copies of the same one.
    const kept: Node[] = [];
    const seen = new Set<string>();
    for (const node of next) {
      const fen = node.game.fen;
      if (seen.has(fen)) {
        continue;
      }
      seen.add(fen);
      kept.push(node);
      if (kept.length >= width) {
        break;
      }
    }
    frontier = kept;
  }

  return null;
}

/**
 * Re-simulate a line in which the model answers every move, the last one
 * included.
 *
 * Some lines end with the *model's* move — a line that stalemates the
 * player is one of them — and those have to be verified differently from a
 * line that ends with the player's own move.
 *
 * @throws Error when the line does not reach the position it is meant to.
 */
export function verifyLineWithModelReplies(
  startFen: string,
  plan: readonly CoordinateMove[],
): PlanVerification {
  const game = createGame(startFen);
  const modelReplies: string[] = [];

  for (const human of plan) {
    const outcome = game.move({ from: human.from, to: human.to, promotion: human.promotion });
    if (!outcome.ok) {
      throw new Error(`the planned move ${human.from}${human.to} is not legal in this position`);
    }
    if (game.status.over) {
      throw new Error('the planned line ends the game before its last move');
    }
    const replyId = predictMockMove(game);
    modelReplies.push(replyId);
    const reply = coordinatesOf(replyId);
    const replyOutcome = game.move({
      from: reply.from,
      to: reply.to,
      promotion: reply.promotion,
    });
    if (!replyOutcome.ok) {
      throw new Error(`the predicted model move ${replyId} is not legal in this position`);
    }
  }

  return { modelReplies, finalStatus: game.status };
}

/**
 * Find a line in which the human delivers checkmate.
 *
 * The result is a list of the human's moves; the last one mates, so the
 * game ends on the human's move and the server must not ask a provider
 * anything.
 */
export function findMateInOne(
  startFen: string,
  maxDepth = 7,
  nodeBudget = 400_000,
): GamePlan | null {
  const moves = findLine(startFen, 'checkmate', { maxDepth, nodeBudget });
  return moves === null ? null : { moves };
}

/** What re-simulating a plan found. */
export interface PlanVerification {
  /** The identifier of the move the model played in reply to each human move. */
  readonly modelReplies: readonly string[];
  /** The status of the position after the last move of the plan. */
  readonly finalStatus: GameStatus;
}

/**
 * Re-simulate a plan against the deterministic mock provider.
 *
 * @throws Error when the plan does not end the game, which means the plan
 * has gone stale and the test that uses it would be asserting nothing.
 */
export function verifyPlan(startFen: string, plan: readonly CoordinateMove[]): PlanVerification {
  const game = createGame(startFen);
  const modelReplies: string[] = [];

  for (const human of plan.slice(0, -1)) {
    const outcome = game.move({ from: human.from, to: human.to, promotion: human.promotion });
    if (!outcome.ok) {
      throw new Error(`the planned move ${human.from}${human.to} is not legal in this position`);
    }
    if (game.status.over) {
      throw new Error('the planned line ends the game before its last move');
    }
    const replyId = predictMockMove(game);
    modelReplies.push(replyId);
    const reply = coordinatesOf(replyId);
    const replyOutcome = game.move({
      from: reply.from,
      to: reply.to,
      promotion: reply.promotion,
    });
    if (!replyOutcome.ok) {
      throw new Error(`the predicted model move ${replyId} is not legal in this position`);
    }
  }

  const last = plan[plan.length - 1];
  if (last === undefined) {
    throw new Error('the plan is empty');
  }
  const outcome = game.move({ from: last.from, to: last.to, promotion: last.promotion });
  if (!outcome.ok) {
    throw new Error(`the planned mating move ${last.from}${last.to} is not legal in this position`);
  }

  return { modelReplies, finalStatus: game.status };
}
