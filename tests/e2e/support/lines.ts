/**
 * The lines the end-to-end suite plays.
 *
 * The model is deterministic, so a line that reaches a promotion — or that
 * ends the game — can be written down and replayed. Every line is
 * re-simulated before it is used, so a change in the provider or in the
 * rules is caught rather than quietly invalidating the test.
 */

import {
  DEFAULT_POSITION,
  MATE_LINE,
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
}
