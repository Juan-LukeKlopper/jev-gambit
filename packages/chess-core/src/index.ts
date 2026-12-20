/**
 * `@jevs-gambit/chess-core` - the rules layer.
 *
 * A thin, well-tested wrapper around `chess.js`: legal moves, stable move
 * identifiers, complete history, branch replay, terminal states and the
 * decision state handed to a provider.
 *
 * This package contains **no AI, evaluation, search or provider logic**. It
 * knows the rules of chess and nothing else.
 */

export type {
  LegalMove,
  PlayedMove,
  DecisionState,
  GameStatus,
  Termination,
  TerminationKind,
  GameResult,
  Color,
  Square,
  PromotionPiece,
  CastlingRight,
} from '@jevs-gambit/contracts';

export type {
  MoveFailureReason,
  MoveOutcome,
  MoveInput,
  ReplayMove,
  VerboseMoveLike,
  ChessGame,
} from './types.js';

export { createGame, replayGame, DEFAULT_POSITION } from './game.js';
export { toLegalMove } from './moves.js';
export {
  FIVEFOLD_REPETITION_PLY,
  THREEFOLD_REPETITION_PLY,
  occurrenceCount,
  positionIdentity,
} from './repetition.js';
export { FIFTY_MOVE_CLAIM_PLY, SEVENTY_FIVE_MOVE_PLY, computeStatus } from './status.js';

export { ChessCoreError, InvalidPositionError, InvalidMoveError, ReplayError } from './errors.js';
export type { InvalidPositionReason, ReplayErrorReason } from './errors.js';
