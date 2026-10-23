/**
 * The typed errors of the rules layer.
 *
 * The package's contract with its callers is that "this position is nonsense"
 * and "this move is not legal" are told apart by *type*, never by reading a
 * message. These tests therefore check the type, the stable reason code, the
 * structured fields and the message — and they check what the message does
 * and does not carry.
 */

import { describe, expect, it } from 'vitest';

import {
  ChessCoreError,
  InvalidMoveError,
  InvalidPositionError,
  ReplayError,
} from '../src/index.js';
import type { ReplayMove } from '../src/types.js';

/** A move that a replay can fail on. */
const OFFENDING_MOVE: ReplayMove = { from: 'e2', to: 'e5' };

describe('the base error', () => {
  it('is an Error that names itself', () => {
    const error = new ChessCoreError('something went wrong');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ChessCoreError');
    expect(error.message).toBe('something went wrong');
  });

  it('keeps the cause it was given', () => {
    const cause = new Error('the underlying failure');
    const error = new ChessCoreError('something went wrong', { cause });

    expect(error.cause).toBe(cause);
  });
});

describe('InvalidPositionError', () => {
  it('reports the invalid-fen reason and keeps the FEN it rejected', () => {
    const fen = 'not a fen';
    const error = new InvalidPositionError(fen);

    expect(error).toBeInstanceOf(ChessCoreError);
    expect(error.name).toBe('InvalidPositionError');
    expect(error.reason).toBe('invalid-fen');
    expect(error.fen).toBe(fen);
    expect(error.message).toBe(`invalid position: ${fen}`);
  });

  it('describes an Error cause by its message', () => {
    const error = new InvalidPositionError('bad fen', { cause: new Error('unbalanced brackets') });

    expect(error.message).toBe('invalid position: unbalanced brackets');
    expect(error.cause).toBeInstanceOf(Error);
  });

  it('describes a string cause by the string itself', () => {
    const error = new InvalidPositionError('bad fen', { cause: 'the third field is nonsense' });

    expect(error.message).toBe('invalid position: the third field is nonsense');
  });

  it('describes a numeric cause by its decimal form', () => {
    const error = new InvalidPositionError('bad fen', { cause: 42 });

    expect(error.message).toBe('invalid position: 42');
  });

  it('describes a boolean cause by its literal form', () => {
    const error = new InvalidPositionError('bad fen', { cause: false });

    expect(error.message).toBe('invalid position: false');
  });

  it('describes an object cause by its JSON form', () => {
    const error = new InvalidPositionError('bad fen', { cause: { field: 'turn', value: 'x' } });

    expect(error.message).toBe('invalid position: {"field":"turn","value":"x"}');
  });

  it('describes a cause that has no JSON form as unknown', () => {
    const error = new InvalidPositionError('bad fen', { cause: () => 'not serialisable' });

    expect(error.message).toBe('invalid position: unknown error');
  });

  it('describes a cause that cannot be serialised at all as unknown', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const error = new InvalidPositionError('bad fen', { cause: circular });

    expect(error.message).toBe('invalid position: unknown error');
  });

  it('describes the cause in the message and nowhere else', () => {
    const error = new InvalidPositionError('bad fen', { cause: { field: 'turn' } });

    expect(error.message).toBe('invalid position: {"field":"turn"}');
    expect(error.fen).toBe('bad fen');
  });
});

describe('InvalidMoveError', () => {
  it('reports the invalid-move reason and keeps the message it was given', () => {
    const error = new InvalidMoveError('invalid from square: "z9"');

    expect(error).toBeInstanceOf(ChessCoreError);
    expect(error.name).toBe('InvalidMoveError');
    expect(error.reason).toBe('invalid-move');
    expect(error.message).toBe('invalid from square: "z9"');
  });

  it('keeps the cause it was given', () => {
    const cause = new Error('the engine refused');
    const error = new InvalidMoveError('invalid san', { cause });

    expect(error.cause).toBe(cause);
  });
});

describe('ReplayError', () => {
  it('names the offending move and its place in the list', () => {
    const error = new ReplayError('illegal-move', 0, OFFENDING_MOVE);

    expect(error).toBeInstanceOf(ChessCoreError);
    expect(error.name).toBe('ReplayError');
    expect(error.reason).toBe('illegal-move');
    expect(error.index).toBe(0);
    expect(error.move).toBe(OFFENDING_MOVE);
    expect(error.failure).toBeUndefined();
    expect(error.message).toBe('cannot replay move 1 (e2e5): illegal-move');
  });

  it('prefers the engine’s refusal reason over the generic one', () => {
    const error = new ReplayError('illegal-move', 2, OFFENDING_MOVE, 'promotion-required');

    expect(error.failure).toBe('promotion-required');
    expect(error.message).toBe('cannot replay move 3 (e2e5): promotion-required');
  });

  it('counts the index of the offending move from one when it is reported', () => {
    const error = new ReplayError('illegal-move', 4, OFFENDING_MOVE);

    expect(error.index).toBe(4);
    expect(error.message).toContain('move 5');
  });

  it('keeps the cause it was given', () => {
    const cause = new Error('the engine refused');
    const error = new ReplayError('illegal-move', 0, OFFENDING_MOVE, 'illegal-move', { cause });

    expect(error.cause).toBe(cause);
  });
});
