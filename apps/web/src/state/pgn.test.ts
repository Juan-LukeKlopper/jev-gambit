/**
 * The PGN export.
 *
 * The export is rebuilt from the server's own history through the rules
 * engine, so it cannot disagree with the game; the only thing the engine
 * cannot know is the *result*, which the server does know. These tests pin
 * that division of labour, and the rule that a PGN carries its result twice
 * - in the `Result` tag and as the last token of the movetext - and that the
 * two must agree.
 */

import type { GameStatus, PlayedMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { exportPgn, pgnFileName, pgnResultToken, withResult, withTermination } from './pgn.js';

/** A status with no result and no termination. */
const PLAYING: GameStatus = {
  over: false,
  claimable: { threefoldRepetition: false, fiftyMoveRule: false },
};

/** A game White won by checkmate. */
const WHITE_WON: GameStatus = {
  over: true,
  result: 'white',
  termination: { kind: 'checkmate', automatic: true, winner: 'white' },
  claimable: { threefoldRepetition: false, fiftyMoveRule: false },
};

/** A game that ended by resignation. */
const RESIGNED: GameStatus = {
  over: true,
  result: 'black',
  termination: { kind: 'resignation', automatic: false, winner: 'black' },
  claimable: { threefoldRepetition: false, fiftyMoveRule: false },
};

/** The opening of the Italian game, as the server would send it. */
const HISTORY: readonly PlayedMove[] = [
  { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
  { id: 'e7e5', san: 'e5', from: 'e7', to: 'e5' },
  { id: 'g1f3', san: 'Nf3', from: 'g1', to: 'f3' },
  { id: 'b8c6', san: 'Nc6', from: 'b8', to: 'c6' },
];

describe('pgnResultToken', () => {
  it('names a win by White', () => {
    expect(pgnResultToken('white')).toBe('1-0');
  });

  it('names a win by Black', () => {
    expect(pgnResultToken('black')).toBe('0-1');
  });

  it('names a draw', () => {
    expect(pgnResultToken('draw')).toBe('1/2-1/2');
  });

  it('names an unfinished game', () => {
    expect(pgnResultToken(undefined)).toBe('*');
  });
});

describe('withResult', () => {
  const PGN = '[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *';

  it('replaces the result in the header and in the movetext', () => {
    const pgn = withResult(PGN, '1-0');

    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn.trimEnd().endsWith('1-0')).toBe(true);
    expect(pgn).not.toContain('"*"');
  });

  it('keeps the movetext', () => {
    expect(withResult(PGN, '1-0')).toContain('1. e4 e5 2. Nf3 Nc6');
  });

  it('appends the result when the movetext has none', () => {
    const pgn = withResult('[Result "*"]\n\n1. e4 e5', '0-1');

    expect(pgn.trimEnd().endsWith('0-1')).toBe(true);
  });

  it('appends the result when the text has no tokens at all', () => {
    const pgn = withResult('', '1/2-1/2');

    expect(pgn.trim()).toBe('1/2-1/2');
  });
});

describe('withTermination', () => {
  it('adds the termination before the result', () => {
    const pgn = withTermination('[Result "0-1"]\n\n1. e4 e5 0-1', 'resignation');

    expect(pgn).toContain('[Termination "resignation"]');
    expect(pgn.indexOf('[Termination')).toBeLessThan(pgn.indexOf('[Result'));
  });

  it('adds the termination to a PGN that has no headers', () => {
    const pgn = withTermination('1. e4 e5 *', 'checkmate');

    expect(pgn.startsWith('[Termination "checkmate"]')).toBe(true);
  });

  it('leaves the PGN alone when there is no termination', () => {
    const pgn = '[Result "1-0"]\n\n1. e4 e5 1-0';

    expect(withTermination(pgn, undefined)).toBe(pgn);
  });

  it('does not add the termination twice', () => {
    const once = withTermination('[Result "0-1"]\n\n1. e4 e5 0-1', 'resignation');

    expect(withTermination(once, 'resignation')).toBe(once);
  });
});

describe('exportPgn', () => {
  it("rebuilds the movetext from the server's history", () => {
    const pgn = exportPgn(HISTORY, PLAYING);

    expect(pgn).toContain('1. e4 e5 2. Nf3 Nc6');
  });

  it("writes the server's result into both places", () => {
    const pgn = exportPgn(HISTORY, WHITE_WON);

    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn.trimEnd().endsWith('1-0')).toBe(true);
  });

  it('writes the termination, which the engine does not know', () => {
    const pgn = exportPgn(HISTORY, RESIGNED);

    expect(pgn).toContain('[Termination "resignation"]');
    expect(pgn).toContain('[Result "0-1"]');
  });

  it('writes no result for a game that is still being played', () => {
    const pgn = exportPgn(HISTORY, PLAYING);

    expect(pgn).toContain('[Result "*"]');
  });

  it('exports an empty game', () => {
    const pgn = exportPgn([], PLAYING);

    expect(pgn).toContain('[Result "*"]');
  });

  it('refuses a history that cannot be replayed', () => {
    // The export is rebuilt by replaying the line, so a history that is not
    // a legal game is an error rather than a half-written file.
    expect(() => exportPgn([{ id: 'e2e5', san: 'e5', from: 'e2', to: 'e5' }], PLAYING)).toThrow();
  });
});

describe('pgnFileName', () => {
  it('names the game and the branch', () => {
    expect(pgnFileName('game-1', 'main')).toBe('jevs-gambit-game-1-main.pgn');
  });

  it('keeps only the characters that are safe in a file name', () => {
    expect(pgnFileName('game/1', 'br anch')).toBe('jevs-gambit-game-1-br-anch.pgn');
  });

  it('names an empty part "game"', () => {
    expect(pgnFileName('', '')).toBe('jevs-gambit-game-game.pgn');
  });

  it('carries nothing but safe characters', () => {
    const name = pgnFileName('game 1/../../etc', 'br anch');

    expect(name).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(name).not.toContain('/');
    expect(name).not.toContain(' ');
  });
});
