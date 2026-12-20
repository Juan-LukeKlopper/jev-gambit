/**
 * The perft harness.
 *
 * Perft counts the leaf nodes of the move tree at a given depth. It is the
 * standard proof that a move generator is complete and correct: a single
 * missing, duplicated or invented move makes the count wrong.
 *
 * The harness drives the package's **public** API only - candidates come from
 * `legalMoves()` and are applied with `moveById()`. That is deliberate: it
 * validates the same code path the server uses to build the candidate set it
 * offers to a decision model. It is also why it is slow.
 */

import { createGame, type ChessGame } from '../src/index.js';

/** Count the leaf nodes at `depth`, using the public candidate set. */
export function perft(game: ChessGame, depth: number): number {
  if (depth === 0) {
    return 1;
  }

  let nodes = 0;
  for (const candidate of game.legalMoves()) {
    if (depth === 1) {
      // The move itself is the leaf; there is no need to apply it.
      nodes += 1;
      continue;
    }
    const child = game.clone();
    const outcome = child.moveById(candidate.id);
    if (!outcome.ok) {
      throw new Error(`perft: ${candidate.id} should be legal in ${game.fen}`);
    }
    nodes += perft(child, depth - 1);
  }
  return nodes;
}

export interface PerftReference {
  readonly name: string;
  readonly fen: string;
  /** Reference node counts, indexed by depth minus one. */
  readonly counts: readonly number[];
}

/**
 * The six standard reference positions, with their published node counts.
 *
 * These are the canonical perft positions used across the chess programming
 * community; the counts are properties of the rules, not of this codebase.
 */
export const PERFT_REFERENCES: readonly PerftReference[] = [
  {
    name: 'startpos',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    counts: [20, 400, 8902, 197281, 4865609],
  },
  {
    name: 'kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    counts: [48, 2039, 97862, 4085603, 193690690],
  },
  {
    name: 'position 3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    counts: [14, 191, 2812, 43238, 674624],
  },
  {
    name: 'position 4',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    counts: [6, 264, 9467, 422333, 15833292],
  },
  {
    name: 'position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    counts: [44, 1486, 62379, 2103487, 89941194],
  },
  {
    name: 'position 6',
    fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    counts: [46, 2079, 89890, 3894594, 164075551],
  },
];

/** Build a game from a reference position. */
export function gameFor(reference: PerftReference): ChessGame {
  return createGame(reference.fen);
}
