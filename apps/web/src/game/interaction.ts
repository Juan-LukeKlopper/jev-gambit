/**
 * Turning a click into an intention.
 *
 * The board never offers an illegal move, so the decision of what a click
 * means is made in one place and tested without a browser.
 */

import type { LegalMove, Square } from '@jevs-gambit/contracts';

import type { HighlightMap } from './legality.js';

/** What the player meant when they touched a square. */
export type ClickIntent =
  /** Select a piece of the player's own. */
  | { readonly kind: 'select'; readonly square: Square }
  /** Move the selected piece to the touched square. */
  | { readonly kind: 'move'; readonly moves: readonly LegalMove[] }
  /** Clear the current selection. */
  | { readonly kind: 'deselect' }
  /** Nothing the board should act on. */
  | { readonly kind: 'ignore' };

/** Everything needed to classify a click. */
export interface ClickContext {
  /** The square currently selected, if any. */
  readonly selected: Square | null;
  /** The square that was touched. */
  readonly clicked: Square;
  /** Legal moves grouped by origin square. */
  readonly highlights: HighlightMap;
  /** Squares holding a piece of the player's own colour. */
  readonly ownPieces: ReadonlySet<Square>;
}

/**
 * Decide what a click means.
 *
 * A click on a legal destination is a move. A click on the selected piece
 * clears the selection. A click on another of the player's own pieces
 * selects that piece instead. Everything else is ignored.
 */
export function classifyClick(context: ClickContext): ClickIntent {
  const { selected, clicked, highlights, ownPieces } = context;

  if (selected !== null) {
    const candidates = highlights.get(selected);
    if (candidates !== undefined) {
      const targets = candidates.filter((move) => move.to === clicked);
      if (targets.length > 0) {
        return { kind: 'move', moves: targets };
      }
    }
    if (selected === clicked) {
      return { kind: 'deselect' };
    }
  }

  if (ownPieces.has(clicked)) {
    const candidates = highlights.get(clicked);
    if (candidates !== undefined && candidates.length > 0) {
      return { kind: 'select', square: clicked };
    }
  }

  return { kind: 'ignore' };
}
