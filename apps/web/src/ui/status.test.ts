/**
 * The status line.
 *
 * The rules layer's own status line names "Jev" for every provider, which
 * is a false attribution when the mock is playing. This module builds the
 * line from the provider's label instead, so the interface always names the
 * model that is actually answering - and it keeps the words "Your move",
 * which a player and a screen reader both rely on.
 */

import { describe, expect, it } from 'vitest';

import {
  describeCheck,
  describeClaimable,
  providerStatusLine,
  type StatusLineInput,
} from './status.js';

/** The status line's input, with the given overrides. */
function input(overrides: Partial<StatusLineInput> = {}): StatusLineInput {
  return {
    turn: 'white',
    humanColor: 'white',
    thinking: false,
    over: false,
    result: undefined,
    termination: undefined,
    shortName: 'Mock',
    ...overrides,
  };
}

describe('providerStatusLine', () => {
  it('says whose move it is when the player is to move', () => {
    expect(providerStatusLine(input())).toBe('Your move - White to play');
  });

  it('says whose move it is when the model is to move', () => {
    const line = providerStatusLine(input({ turn: 'black', humanColor: 'white' }));

    expect(line).toBe('Mock to move - Black to play');
  });

  it('names the provider that is thinking', () => {
    const line = providerStatusLine(input({ thinking: true, shortName: 'Jev' }));

    expect(line).toBe('Jev is thinking...');
  });

  it('reports the result when the game is over', () => {
    const line = providerStatusLine(
      input({ over: true, result: 'white', termination: 'checkmate' }),
    );

    expect(line).toBe('White wins by checkmate');
  });

  it('reports a game that is over with no result', () => {
    expect(providerStatusLine(input({ over: true }))).toBe('Game over');
  });

  it('reports the result before anything else', () => {
    const line = providerStatusLine(
      input({ over: true, result: 'draw', termination: 'stalemate', thinking: true }),
    );

    expect(line).toBe('Draw by stalemate');
  });
});

describe('describeCheck', () => {
  it('says nothing when nobody is in check', () => {
    expect(describeCheck(false, 'white')).toBe('');
  });

  it('says that White is in check', () => {
    expect(describeCheck(true, 'white')).toBe('White is in check.');
  });

  it('says that Black is in check', () => {
    expect(describeCheck(true, 'black')).toBe('Black is in check.');
  });
});

describe('describeClaimable', () => {
  it('says nothing when the server reported nothing', () => {
    expect(describeClaimable(undefined)).toBe('');
  });

  it('says nothing when neither draw can be claimed', () => {
    expect(describeClaimable({ threefoldRepetition: false, fiftyMoveRule: false })).toBe('');
  });

  it('names the threefold repetition', () => {
    const note = describeClaimable({ threefoldRepetition: true, fiftyMoveRule: false });

    expect(note).toContain('threefold repetition');
    expect(note).toContain('does not record a claim');
  });

  it('names the fifty-move rule', () => {
    const note = describeClaimable({ threefoldRepetition: false, fiftyMoveRule: true });

    expect(note).toContain('fifty-move rule');
  });

  it('names both when both can be claimed', () => {
    const note = describeClaimable({ threefoldRepetition: true, fiftyMoveRule: true });

    expect(note).toContain('threefold repetition');
    expect(note).toContain('fifty-move rule');
    expect(note).toContain(' and ');
  });
});
