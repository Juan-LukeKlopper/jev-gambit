/**
 * The conversion of engine moves into the contract's shapes, and the flag
 * vocabulary that goes with them.
 *
 * The identifier is what the server looks up and what the provider sees as
 * the option name, so it must be stable and must never be ambiguous. The
 * flags are the part of the contract that is easiest to get wrong: the
 * engine and the contract do not use the same spelling, and the engine's
 * spelling has changed between versions.
 */

import { legalMoveSchema, playedMoveSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { InvalidMoveError } from '../src/errors.js';
import {
  isPromotionPiece,
  isSquare,
  moveId,
  normaliseFlags,
  parseMoveId,
  toLegalMove,
  toPlayedMove,
} from '../src/moves.js';

describe('isSquare', () => {
  it('accepts every square of the board', () => {
    for (const square of ['a1', 'e4', 'h8']) {
      expect(isSquare(square), square).toBe(true);
    }
  });

  it('refuses anything that is not a square', () => {
    for (const value of ['A1', 'e9', 'z1', 'e', '', 'e44', ' e4']) {
      expect(isSquare(value), value).toBe(false);
    }
  });
});

describe('isPromotionPiece', () => {
  it('accepts the four promotion pieces', () => {
    for (const piece of ['q', 'r', 'b', 'n']) {
      expect(isPromotionPiece(piece), piece).toBe(true);
    }
  });

  it('refuses everything else', () => {
    for (const piece of ['k', 'p', 'Q', '', 'qr']) {
      expect(isPromotionPiece(piece), piece).toBe(false);
    }
  });
});

describe('moveId', () => {
  it('is the two squares', () => {
    expect(moveId('e2', 'e4')).toBe('e2e4');
  });

  it('is the two squares and the promotion piece', () => {
    expect(moveId('e7', 'e8', 'q')).toBe('e7e8q');
  });
});

describe('parseMoveId', () => {
  it('reads a plain move', () => {
    expect(parseMoveId('e2e4')).toEqual({ from: 'e2', to: 'e4' });
  });

  it('reads a promotion', () => {
    expect(parseMoveId('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
  });

  it('refuses anything that is not a well-formed identifier', () => {
    for (const id of ['', 'e2', 'e2e4x', 'E2E4', 'z9z9', 'e2e4qq']) {
      expect(parseMoveId(id), id).toBeNull();
    }
  });
});

describe('normaliseFlags', () => {
  it('reports no flags when the engine gave none', () => {
    expect(normaliseFlags(undefined)).toEqual([]);
  });

  it('translates the engine’s single letters into the contract’s vocabulary', () => {
    expect(normaliseFlags('k')).toEqual(['K']);
    expect(normaliseFlags('q')).toEqual(['Q']);
    expect(normaliseFlags('e')).toEqual(['e']);
    expect(normaliseFlags('p')).toEqual(['p']);
  });

  it('accepts the contract’s own spelling too', () => {
    expect(normaliseFlags('K')).toEqual(['K']);
    expect(normaliseFlags('Q')).toEqual(['Q']);
  });

  it('drops the flags the contract does not model', () => {
    // A capture (`c`) and a double pawn push (`b`) are not contract flags.
    expect(normaliseFlags('c')).toEqual([]);
    expect(normaliseFlags('b')).toEqual([]);
    expect(normaliseFlags('cp')).toEqual(['p']);
  });

  it('accepts an array of flags as well as a string', () => {
    expect(normaliseFlags(['K', 'p'])).toEqual(['K', 'p']);
  });

  it('always reports the flags in the canonical order', () => {
    expect(normaliseFlags('pk')).toEqual(['K', 'p']);
    expect(normaliseFlags(['p', 'k'])).toEqual(['K', 'p']);
    expect(normaliseFlags('eq')).toEqual(['Q', 'e']);
  });

  it('never repeats a flag', () => {
    expect(normaliseFlags('kk')).toEqual(['K']);
  });
});

describe('toLegalMove', () => {
  it('carries no flag key when the engine reported no flags', () => {
    const move = toLegalMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'p' });

    expect(move.flags).toBeUndefined();
    expect(move.capture).toBeUndefined();
    expect(move.promotion).toBeUndefined();
    expect(legalMoveSchema.safeParse(move).success).toBe(true);
  });

  it('refuses a description with no SAN', () => {
    expect(() => toLegalMove({ from: 'e2', to: 'e4', san: '', piece: 'p' })).toThrow(
      InvalidMoveError,
    );
  });

  it('refuses a description whose destination is not a square', () => {
    expect(() => toLegalMove({ from: 'e2', to: 'e9', san: 'e4', piece: 'p' })).toThrow(
      InvalidMoveError,
    );
  });

  it('refuses a description whose piece is not a piece', () => {
    expect(() => toLegalMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'x' })).toThrow(
      InvalidMoveError,
    );
  });

  it('refuses a promotion piece outside q/r/b/n', () => {
    expect(() =>
      toLegalMove({ from: 'e7', to: 'e8', san: 'e8=Q', piece: 'p', promotion: 'k' }),
    ).toThrow(InvalidMoveError);
  });

  it('refuses a captured piece that is not a piece', () => {
    expect(() =>
      toLegalMove({ from: 'e2', to: 'e4', san: 'exd4', piece: 'p', captured: 'x' }),
    ).toThrow(InvalidMoveError);
  });

  it('reports what was wrong', () => {
    expect(() => toLegalMove({ from: 'e2', to: 'e4', san: '', piece: 'p' })).toThrow(/invalid san/);
    expect(() => toLegalMove({ from: 'e9', to: 'e4', san: 'e4', piece: 'p' })).toThrow(
      /invalid from square/,
    );
    expect(() => toLegalMove({ from: 'e2', to: 'e9', san: 'e4', piece: 'p' })).toThrow(
      /invalid to square/,
    );
    expect(() => toLegalMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'x' })).toThrow(
      /invalid piece/,
    );
    expect(() =>
      toLegalMove({ from: 'e7', to: 'e8', san: 'e8=Q', piece: 'p', promotion: 'k' }),
    ).toThrow(/invalid promotion piece/);
  });
});

describe('toPlayedMove', () => {
  it('converts a verbose move into a contract move', () => {
    const played = toPlayedMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'p' });

    expect(played).toEqual({ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' });
    expect(playedMoveSchema.safeParse(played).success).toBe(true);
  });

  it('carries the promotion piece when there is one', () => {
    const played = toPlayedMove({
      from: 'e7',
      to: 'e8',
      san: 'e8=Q+',
      piece: 'p',
      promotion: 'q',
    });

    expect(played).toEqual({
      id: 'e7e8q',
      san: 'e8=Q+',
      from: 'e7',
      to: 'e8',
      promotion: 'q',
    });
    expect(playedMoveSchema.safeParse(played).success).toBe(true);
  });

  it('carries no promotion key when the move did not promote', () => {
    const played = toPlayedMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'p' });

    expect('promotion' in played).toBe(false);
  });

  it('refuses a description that cannot be represented', () => {
    expect(() => toPlayedMove({ from: 'e9', to: 'e4', san: 'e4', piece: 'p' })).toThrow(
      InvalidMoveError,
    );
    expect(() => toPlayedMove({ from: 'e2', to: 'e9', san: 'e4', piece: 'p' })).toThrow(
      InvalidMoveError,
    );
    expect(() => toPlayedMove({ from: 'e2', to: 'e4', san: '', piece: 'p' })).toThrow(
      InvalidMoveError,
    );
    expect(() =>
      toPlayedMove({ from: 'e7', to: 'e8', san: 'e8=Q', piece: 'p', promotion: 'k' }),
    ).toThrow(InvalidMoveError);
  });

  it('does not need a piece, because a played move does not name one', () => {
    const played = toPlayedMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'p' });

    expect(played).not.toHaveProperty('piece');
  });
});
