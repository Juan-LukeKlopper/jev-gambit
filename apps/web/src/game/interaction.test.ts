/**
 * Turning a click into an intention.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { LegalMove, Square } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { buildHighlightMap } from './legality.js';
import { classifyClick } from './interaction.js';

const game = createGame();
const highlights = buildHighlightMap(game.legalMoves());

const ownPieces = new Set<Square>([
  'a1',
  'b1',
  'c1',
  'd1',
  'e1',
  'f1',
  'g1',
  'h1',
  'a2',
  'b2',
  'c2',
  'd2',
  'e2',
  'f2',
  'g2',
  'h2',
]);

function click(clicked: Square, selected: Square | null = null) {
  return classifyClick({ selected, clicked, highlights, ownPieces });
}

describe('classifyClick', () => {
  it('selects a piece of the player’s own', () => {
    expect(click('e2')).toEqual({ kind: 'select', square: 'e2' });
  });

  it('ignores a square with no piece and no legal move', () => {
    expect(click('e5')).toEqual({ kind: 'ignore' });
    expect(click('a7')).toEqual({ kind: 'ignore' });
  });

  it('moves when a legal destination is touched', () => {
    const intent = click('e4', 'e2');
    expect(intent.kind).toBe('move');
    if (intent.kind === 'move') {
      expect(intent.moves.map((move: LegalMove) => move.id)).toEqual(['e2e4']);
    }
  });

  it('clears the selection when the selected piece is touched again', () => {
    expect(click('e2', 'e2')).toEqual({ kind: 'deselect' });
  });

  it('switches the selection to another of the player’s pieces', () => {
    expect(click('d2', 'e2')).toEqual({ kind: 'select', square: 'd2' });
  });

  it('ignores a square that is neither a destination nor the player’s own', () => {
    expect(click('h5', 'e2')).toEqual({ kind: 'ignore' });
  });

  it('ignores a piece of the player’s own that cannot move', () => {
    const blocked = new Set<Square>(ownPieces);
    blocked.delete('e2');
    const pinned = classifyClick({
      selected: null,
      clicked: 'e2',
      highlights: new Map(),
      ownPieces: blocked,
    });
    expect(pinned).toEqual({ kind: 'ignore' });
  });
});
