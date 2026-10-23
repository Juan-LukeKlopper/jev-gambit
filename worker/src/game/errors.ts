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

import { ERROR_CODES, type ErrorCode } from '@jevs-gambit/contracts';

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

// ── Lifecycle-bound errors (ADR-015) ───────────────────────────────────────

/**
 * The codes this layer reports when a game has reached one of its limits.
 *
 * Both are members of the contract's error vocabulary
 * (`packages/contracts/src/api.ts`), so the refusal body validates against
 * `errorResponseSchema` and the browser can read it — the client knows what
 * `game-length-limit` and `branch-limit` mean.
 *
 * The constants are derived from the contract's own table rather than
 * written out as strings, so the type checker refuses a code the contract
 * does not list. There is no longer a way to emit an error the browser
 * cannot parse.
 *
 *  - `game-length-limit`: a move would take a branch past `MAX_GAME_PLIES`.
 *  - `branch-limit`: branch creation would pass `MAX_GAME_BRANCHES`.
 */
export const GAME_LENGTH_LIMIT_CODE = ERROR_CODES['game-length-limit'];
export const BRANCH_LIMIT_CODE = ERROR_CODES['branch-limit'];

/** The HTTP status every lifecycle-bound refusal carries. */
export const LIMIT_HTTP_STATUS = 409;

/** Builds the refusal for a move that would exceed the branch's ply cap. */
export function gameLengthLimitError(detail?: string): GameError {
  return new GameError(
    GAME_LENGTH_LIMIT_CODE,
    'This line has reached the maximum game length. Start a new game, or continue on another branch.',
    {
      status: LIMIT_HTTP_STATUS,
      ...(detail === undefined ? {} : { detail }),
    },
  );
}

/** Builds the refusal for creating one branch too many. */
export function branchLimitError(detail?: string): GameError {
  return new GameError(
    BRANCH_LIMIT_CODE,
    'This game already has the maximum number of branches. Start a new game instead.',
    {
      status: LIMIT_HTTP_STATUS,
      ...(detail === undefined ? {} : { detail }),
    },
  );
}

// ── Turn lifecycle (CON-P2-003) ────────────────────────────────────────────

/**
 * The code for an ambiguous turn outcome (ADR-013).
 *
 * The turn may or may not have reached the provider, so it is neither
 * committed nor retried: the server refuses with this code and leaves the
 * decision to the player.
 */
export const TURN_AMBIGUOUS_CODE = ERROR_CODES['turn-ambiguous'];

/** The HTTP status an ambiguous turn carries. */
export const TURN_AMBIGUOUS_HTTP_STATUS = 409;

/**
 * Builds the recovery guidance error for an ambiguous turn.
 *
 * The message says what happened and what the server did *not* do: it did
 * not retry the turn, because the first attempt may already have been
 * billed. The client adds the recovery guidance the player needs, because
 * only the browser knows what the board looks like.
 */
export function turnAmbiguousError(detail?: string): GameError {
  return new GameError(
    TURN_AMBIGUOUS_CODE,
    'The model may or may not have answered this turn. The server did not retry it automatically, because the call may already have been billed.',
    {
      status: TURN_AMBIGUOUS_HTTP_STATUS,
      ...(detail === undefined ? {} : { detail }),
    },
  );
}
