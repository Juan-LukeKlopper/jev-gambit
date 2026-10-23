/**
 * The game implementation.
 *
 * This is a thin, well-typed shell around `chess.js`. The engine owns every
 * rule; this module owns the identifier scheme, the failure vocabulary, the
 * status model and the immutability guarantees the rest of the application
 * relies on.
 */

import type {
  Color,
  DecisionState,
  GameStatus,
  LegalMove,
  PlayedMove,
  PromotionPiece,
  Square,
} from '@jevs-gambit/contracts';
import { Chess } from 'chess.js';

import { buildDecisionState, DEFAULT_RECENT_LIMIT } from './decision.js';
import { InvalidPositionError, ReplayError } from './errors.js';
import { halfmoveClock } from './fen.js';
import { isPromotionPiece, isSquare, moveId, parseMoveId, toLegalMove } from './moves.js';
import { buildPgn } from './pgn.js';
import { RepetitionLedger, FIVEFOLD_REPETITION_PLY } from './repetition.js';
import { computeStatus, SEVENTY_FIVE_MOVE_PLY } from './status.js';
import type { ChessGame, MoveInput, MoveOutcome, ReplayMove } from './types.js';

/** The standard starting position. */
export const DEFAULT_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

interface MoveCache {
  readonly hash: string;
  readonly moves: readonly LegalMove[];
}

class ChessGameImpl implements ChessGame {
  private readonly chess: Chess;

  /** The position the line started from, used to rebuild clones. */
  private readonly startFen: string;

  /** Every move played on this line, oldest first. */
  private readonly played: PlayedMove[] = [];

  /**
   * The occurrences of every position of this line, keyed by identity.
   *
   * Repetition is branch-local: the ledger starts with the line's own
   * starting position and grows by exactly one entry per applied move, so
   * positions reached in other branches are never counted here.
   */
  private readonly repetitions: RepetitionLedger;

  /**
   * The legal move list of the current position.
   *
   * Keyed by the position hash: the hash changes with every move, so a stale
   * cache can never be used, and the legal move set of two positions with the
   * same hash is by definition the same.
   */
  private cache: MoveCache | null = null;

  constructor(chess: Chess, startFen: string) {
    this.chess = chess;
    this.startFen = startFen;
    this.repetitions = new RepetitionLedger();
    this.repetitions.add(chess.fen());
  }

  get fen(): string {
    return this.chess.fen();
  }

  get turn(): Color {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  get isCheck(): boolean {
    return this.chess.isCheck();
  }

  get status(): GameStatus {
    return computeStatus(this.chess, this.repetitions);
  }

  occurrenceCount(): number {
    return this.repetitions.occurrencesOf(this.chess.fen());
  }

  legalMoves(): LegalMove[] {
    const moves = this.legalMoveList();
    if (moves.length === 0) {
      // Checkmate or stalemate: the engine offers nothing.
      return [];
    }
    if (this.isAutomaticallyOver()) {
      // The game is over (insufficient material, the seventy-five move rule
      // or fivefold repetition). The caller must not ask a model to move.
      return [];
    }
    return moves.slice();
  }

  /**
   * The raw legal move list of the current position, cached by position hash.
   */
  private legalMoveList(): readonly LegalMove[] {
    const hash = this.chess.hash();
    const cached = this.cache;
    if (cached !== null && cached.hash === hash) {
      return cached.moves;
    }
    const moves = this.chess
      .moves({ verbose: true })
      .map((move) => Object.freeze(toLegalMove(move)));
    this.cache = { hash, moves };
    return moves;
  }

  /**
   * Whether the position is ended by a rule that leaves no room for a move.
   *
   * Checkmate and stalemate need no special case: the engine generates no
   * legal move in either. Insufficient material, the seventy-five move rule
   * and fivefold repetition do, so they are checked here.
   */
  private isAutomaticallyOver(): boolean {
    if (this.chess.isInsufficientMaterial()) {
      return true;
    }
    if (this.repetitions.occurrencesOf(this.chess.fen()) >= FIVEFOLD_REPETITION_PLY) {
      return true;
    }
    return halfmoveClock(this.chess.fen()) >= SEVENTY_FIVE_MOVE_PLY;
  }

  legalMoveIds(): string[] {
    return this.legalMoves().map((move) => move.id);
  }

  hasLegalMoveId(id: string): boolean {
    return this.legalMoves().some((move) => move.id === id);
  }

  move(input: MoveInput): MoveOutcome {
    const from = input.from;
    const to = input.to;
    if (!isSquare(from) || !isSquare(to)) {
      return { ok: false, reason: 'illegal-move' };
    }
    const promotion = input.promotion;
    if (promotion !== undefined && !isPromotionPiece(promotion)) {
      return { ok: false, reason: 'promotion-invalid' };
    }

    const candidates = this.legalMoves().filter((move) => move.from === from && move.to === to);
    if (candidates.length === 0) {
      return { ok: false, reason: 'illegal-move' };
    }

    const promotes = candidates.some((move) => move.promotion !== undefined);
    if (promotes) {
      if (promotion === undefined) {
        return { ok: false, reason: 'promotion-required' };
      }
      const match = candidates.find((move) => move.promotion === promotion);
      if (match === undefined) {
        return { ok: false, reason: 'illegal-move' };
      }
      return this.play(match);
    }

    if (promotion !== undefined) {
      return { ok: false, reason: 'promotion-invalid' };
    }
    const match = candidates[0];
    if (match === undefined) {
      return { ok: false, reason: 'illegal-move' };
    }
    return this.play(match);
  }

  moveById(id: string): MoveOutcome {
    if (parseMoveId(id) === null) {
      return { ok: false, reason: 'unknown-move' };
    }
    const match = this.legalMoves().find((move) => move.id === id);
    if (match === undefined) {
      return { ok: false, reason: 'unknown-move' };
    }
    return this.play(match);
  }

  history(): readonly PlayedMove[] {
    return this.played.slice();
  }

  sanHistory(): readonly string[] {
    return this.played.map((move) => move.san);
  }

  pgn(): string {
    return buildPgn(this.chess, this.status.result);
  }

  decisionState(recentLimit: number = DEFAULT_RECENT_LIMIT): DecisionState {
    return buildDecisionState(this.chess, this.sanHistory(), recentLimit);
  }

  clone(): ChessGame {
    const cloned = build(this.startFen);
    for (const played of this.played) {
      cloned.applyMove(played.from, played.to, played.promotion);
    }
    return cloned;
  }

  /**
   * Play a move that is known to be legal.
   *
   * The engine throws when a move is not legal; a thrown error leaves the
   * position untouched, so a refusal is always atomic.
   */
  private play(match: LegalMove): MoveOutcome {
    try {
      return { ok: true, move: this.applyMove(match.from, match.to, match.promotion) };
    } catch {
      return { ok: false, reason: 'illegal-move' };
    }
  }

  private applyMove(from: Square, to: Square, promotion?: PromotionPiece): PlayedMove {
    const engineMove = this.chess.move({ from, to, promotion });
    const played: PlayedMove = { id: moveId(from, to, promotion), san: engineMove.san, from, to };
    if (promotion !== undefined) {
      played.promotion = promotion;
    }
    const frozen = Object.freeze(played);
    this.played.push(frozen);
    this.cache = null;
    // Counted only after the engine accepted the move: a refused move never
    // reaches the ledger, so the rules layer's bookkeeping is atomic too.
    this.repetitions.add(this.chess.fen());
    return frozen;
  }
}

function build(startFen: string): ChessGameImpl {
  let chess: Chess;
  try {
    chess = new Chess(startFen);
  } catch (error) {
    throw new InvalidPositionError(startFen, { cause: error });
  }
  return new ChessGameImpl(chess, chess.fen());
}

/**
 * Create a game.
 *
 * @param fen the starting position; the standard position when omitted.
 * @throws InvalidPositionError if the FEN does not describe a legal position.
 */
export function createGame(fen?: string): ChessGame {
  return build(fen ?? DEFAULT_POSITION);
}

/**
 * Rebuild a game from a list of moves.
 *
 * This is how a branch is reconstructed: the server stores the line, not the
 * position, so a branch is replayed move by move.
 *
 * @throws InvalidPositionError if the starting FEN is not a legal position.
 * @throws ReplayError if a move in the list is not legal. Nothing is skipped.
 */
export function replayGame(startFen: string, moves: readonly ReplayMove[]): ChessGame {
  const game = build(startFen);
  let index = 0;
  for (const move of moves) {
    const outcome = game.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (!outcome.ok) {
      throw new ReplayError('illegal-move', index, move, outcome.reason);
    }
    index += 1;
  }
  return game;
}
