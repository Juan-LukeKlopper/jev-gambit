/**
 * The local legal-move bookkeeping.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { LegalMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { buildHighlightMap, reconcileLegalMoves } from './legality.js';

function move(partial: Partial<LegalMove> & { id: string; from: string; to: string }): LegalMove {
  return {
    san: partial.id,
    piece: 'p',
    ...partial,
  };
}

describe('buildHighlightMap', () => {
  it('groups the legal moves by the square they start from', () => {
    const game = createGame();
    const map = buildHighlightMap(game.legalMoves());

    // Eight pawns and two knights can move; the rooks and the king are
    // blocked by their own pieces.
    expect(map.size).toBe(10);
    expect(map.get('e2')).toHaveLength(2);
    expect(
      map
        .get('e2')
        ?.map((entry) => entry.id)
        .sort(),
    ).toEqual(['e2e3', 'e2e4']);
    expect(
      map
        .get('g1')
        ?.map((entry) => entry.id)
        .sort(),
    ).toEqual(['g1f3', 'g1h3']);
  });

  it('keeps every move that starts on the same square', () => {
    const game = createGame();
    const map = buildHighlightMap(game.legalMoves());
    const total = [...map.values()].reduce((count, entries) => count + entries.length, 0);

    expect(total).toBe(game.legalMoves().length);
  });
});

describe('reconcileLegalMoves', () => {
  it('reports no divergence when the two sets agree', () => {
    const game = createGame();
    const result = reconcileLegalMoves(game.legalMoves(), game.legalMoves());

    expect(result.diverged).toBe(false);
    expect(result.moves).toHaveLength(20);
  });

  it('reports a divergence and keeps the server’s moves', () => {
    const game = createGame();
    const server = game.legalMoves();
    const local = server.filter((entry) => entry.id !== 'e2e4');

    const result = reconcileLegalMoves(server, local);

    expect(result.diverged).toBe(true);
    expect(result.moves).toHaveLength(20);
    expect(result.moves.map((entry) => entry.id)).toContain('e2e4');
  });

  it('does not confuse two sets that only differ in order', () => {
    const game = createGame();
    const server = game.legalMoves();
    const reversed = [...server].reverse();

    expect(reconcileLegalMoves(server, reversed).diverged).toBe(false);
  });

  it('spots a set with an extra move', () => {
    const game = createGame();
    const server = game.legalMoves();
    const local = [...server, move({ id: 'e2e5', from: 'e2', to: 'e5' })];

    expect(reconcileLegalMoves(server, local).diverged).toBe(true);
  });
});
