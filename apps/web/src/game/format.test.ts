/**
 * The sentences the interface speaks.
 */

import type { PlayedMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  colorName,
  describeStatus,
  formatAlternative,
  formatHistoryRows,
  formatHistoryText,
  formatLastMove,
  formatResult,
  formatStatusLine,
} from './format.js';

const HISTORY: PlayedMove[] = [
  { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
  { id: 'e7e5', san: 'e5', from: 'e7', to: 'e5' },
  { id: 'g1f3', san: 'Nf3', from: 'g1', to: 'f3' },
];

describe('formatStatusLine', () => {
  it('says whose move it is', () => {
    expect(
      formatStatusLine({
        turn: 'white',
        humanColor: 'white',
        thinking: false,
        over: false,
        result: undefined,
        termination: undefined,
      }),
    ).toBe('Your move - White to play');

    expect(
      formatStatusLine({
        turn: 'black',
        humanColor: 'white',
        thinking: false,
        over: false,
        result: undefined,
        termination: undefined,
      }),
    ).toBe('Jev to move - Black to play');
  });

  it('says that the model is thinking', () => {
    expect(
      formatStatusLine({
        turn: 'black',
        humanColor: 'white',
        thinking: true,
        over: false,
        result: undefined,
        termination: undefined,
      }),
    ).toBe('Jev is thinking...');
  });

  it('says how the game ended', () => {
    expect(
      formatStatusLine({
        turn: 'black',
        humanColor: 'white',
        thinking: false,
        over: true,
        result: 'white',
        termination: 'checkmate',
      }),
    ).toBe('White wins by checkmate');
  });
});

describe('formatResult', () => {
  it('describes each outcome', () => {
    expect(formatResult('white', 'checkmate')).toBe('White wins by checkmate');
    expect(formatResult('black', 'resignation')).toBe('Black wins by resignation');
    expect(formatResult('draw', 'stalemate')).toBe('Draw by stalemate');
    expect(formatResult('draw', undefined)).toBe('Draw');
    expect(formatResult(undefined, undefined)).toBe('Game over');
  });

  it('describes a status from the server', () => {
    expect(describeStatus({ over: false })).toBe('The game is still on.');
    expect(
      describeStatus({
        over: true,
        result: 'draw',
        termination: { kind: 'stalemate', automatic: true },
      }),
    ).toBe('Draw by stalemate');
  });
});

describe('the move list', () => {
  it('groups the moves into rows', () => {
    expect(formatHistoryRows(HISTORY)).toEqual([
      { number: 1, white: 'e4', black: 'e5' },
      { number: 2, white: 'Nf3', black: null },
    ]);
  });

  it('renders the move list as text', () => {
    expect(formatHistoryText(HISTORY)).toBe('1. e4 e5 2. Nf3');
    expect(formatHistoryText([])).toBe('No moves yet.');
  });

  it('announces the last move', () => {
    expect(formatLastMove(HISTORY)).toBe('Last move: Nf3');
    expect(formatLastMove([])).toBe('No moves yet.');
  });
});

describe('alternatives', () => {
  it('calls the number a preference and not a chance of winning', () => {
    const text = formatAlternative({ id: 'e2e4', san: 'e4', probability: 0.42 });
    expect(text).toBe('e4 - 42% preference');
    expect(text).not.toMatch(/win/i);
  });
});

describe('colour names', () => {
  it('names the colours', () => {
    expect(colorName('white')).toBe('White');
    expect(colorName('black')).toBe('Black');
  });
});
