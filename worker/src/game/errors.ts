/**
 * The domain error vocabulary.
 *
 * Every failure the game layer can produce is one of these: a stable error
 * code from the contract, a message that is safe to show to a user, and an
 * optional server-side detail that never crosses the wire.
 *
 * The distinction between `message` and `detail` matters. `message` is shown
 * to the player, so it is written by hand and carries no internal state.
 * `detail` is for the log: it may name a provider, a candidate count or a
 * storage key, and it is never serialised into a response.
 *
 * `status` overrides the HTTP status the error code would normally carry.
 * It exists for the one case where the same code means two different
 * things: `invalid-provider-selection` is an upstream fault (502) when the
 * *provider* chose something impossible, and a client mistake (422) when
 * the *client* asked to branch on an alternative that was never offered.
 */

import type { ErrorCode } from '@jevs-gambit/contracts';

/** The extra context a domain error may carry. */
export interface GameErrorOptions {
  /** Server-side context for the log. Never sent to the client. */
  readonly detail?: string | undefined;
  /** Overrides the HTTP status the error code would normally carry. */
  readonly status?: number | undefined;
}

export class GameError extends Error {
  /** The stable, machine-readable code from the contract. */
  readonly code: ErrorCode;

  /** Server-side context for the log. Never sent to the client. */
  readonly detail: string | undefined;

  /** The HTTP status to answer with, when it differs from the code's. */
  readonly status: number | undefined;

  /**
   * @param code the contract error code.
   * @param message a message that is safe to show to a player.
   * @param options either the full options object, or a bare string which is
   * shorthand for `{ detail }` — the common case, since most domain errors
   * only want to add a line of server-side context.
   */
  constructor(code: ErrorCode, message: string, options: GameErrorOptions | string = {}) {
    super(message);
    this.name = 'GameError';
    this.code = code;
    if (typeof options === 'string') {
      this.detail = options;
      this.status = undefined;
    } else {
      this.detail = options.detail;
      this.status = options.status;
    }
  }
}

/**
 * Narrows an unknown thrown value to a {@link GameError}.
 *
 * Anything that is not already a domain error becomes an internal error: an
 * unexpected exception must never be reported to the client as if it were a
 * deliberate refusal.
 */
export function toGameError(error: unknown): GameError {
  if (error instanceof GameError) {
    return error;
  }
  return new GameError('internal-error', 'Something went wrong. Please try again.', {
    detail: describeError(error),
  });
}

/**
 * Describes an unknown thrown value for the log.
 *
 * Only the error's name is used, never its message: an unexpected message
 * may carry a fragment of a provider response or a credential.
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.name;
  }
  return typeof error;
}
