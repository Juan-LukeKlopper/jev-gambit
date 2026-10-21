/**
 * Typed errors.
 *
 * Callers of this package are expected to distinguish "the position you gave
 * me is nonsense" from "the move you gave me is not legal". Both are
 * represented by dedicated error classes rather than by message sniffing.
 */

import type { MoveFailureReason, ReplayMove } from './types.js';

/** Base class for every error this package throws. */
export class ChessCoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ChessCoreError';
  }
}

/** Why a position was rejected. */
export type InvalidPositionReason = 'invalid-fen';

/** Thrown when a FEN cannot be parsed into a legal position. */
export class InvalidPositionError extends ChessCoreError {
  readonly reason: InvalidPositionReason = 'invalid-fen';
  /** The FEN that was rejected. */
  readonly fen: string;

  constructor(fen: string, options?: { cause?: unknown }) {
    super(`invalid position: ${describeCause(options?.cause) ?? fen}`, options);
    this.name = 'InvalidPositionError';
    this.fen = fen;
  }
}

/** Thrown when a move description cannot be turned into a legal move. */
export class InvalidMoveError extends ChessCoreError {
  readonly reason = 'invalid-move' as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'InvalidMoveError';
  }
}

/** Why a replay failed. */
export type ReplayErrorReason = 'illegal-move';

/** Thrown when a recorded line cannot be replayed. */
export class ReplayError extends ChessCoreError {
  readonly reason: ReplayErrorReason;
  /** The index of the offending move within the replayed list. */
  readonly index: number;
  /** The offending move. */
  readonly move: ReplayMove;
  /** The underlying refusal reason, when there was one. */
  readonly failure?: MoveFailureReason;

  constructor(
    reason: ReplayErrorReason,
    index: number,
    move: ReplayMove,
    failure?: MoveFailureReason,
    options?: { cause?: unknown },
  ) {
    super(
      `cannot replay move ${index + 1} (${move.from}${move.to}): ${failure ?? reason}`,
      options,
    );
    this.name = 'ReplayError';
    this.reason = reason;
    this.index = index;
    this.move = move;
    if (failure !== undefined) {
      this.failure = failure;
    }
  }
}

function describeCause(cause: unknown): string | undefined {
  if (cause === undefined) {
    return undefined;
  }
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === 'string') {
    return cause;
  }
  if (typeof cause === 'number' || typeof cause === 'boolean') {
    return cause.toString();
  }
  try {
    return JSON.stringify(cause) ?? 'unknown error';
  } catch {
    return 'unknown error';
  }
}
