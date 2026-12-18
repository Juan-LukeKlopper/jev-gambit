/**
 * Chess domain contracts.
 *
 * These types are the vocabulary shared by the browser, the worker and the
 * provider adapters. Everything here is validated at runtime with Zod: a
 * value crossing a trust boundary is never trusted on the strength of its
 * TypeScript type alone.
 *
 * Move identifiers are stable, human-inspectable and collision-free:
 *
 *   `e2e4`    — pawn e2 to e4
 *   `e7e8q`   — pawn e7 to e8, promoting to queen
 *
 * The identifier set is deliberately a subset of the character class accepted
 * by every supported provider's question-option key grammar (letters, digits,
 * `_`, `.`, `-`), so a move id can be used verbatim as a model option name.
 */

import { z } from 'zod';
import { jevStyleSchema } from './style.js';

export const CONTRACT_VERSION = 1;

export const SQUARE_PATTERN = /^[a-h][1-8]$/;
export const MOVE_ID_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** A board square in algebraic notation, e.g. `e4`. */
export const squareSchema = z.string().regex(SQUARE_PATTERN, 'expected an algebraic square');
export type Square = z.infer<typeof squareSchema>;

/** A stable legal-move identifier, e.g. `e2e4` or `e7e8q`. */
export const moveIdSchema = z.string().regex(MOVE_ID_PATTERN, 'expected a legal-move identifier');
export type MoveId = z.infer<typeof moveIdSchema>;

export const pieceSchema = z.enum(['p', 'n', 'b', 'r', 'q', 'k']);
export type Piece = z.infer<typeof pieceSchema>;

export const promotionPieceSchema = z.enum(['q', 'r', 'b', 'n']);
export type PromotionPiece = z.infer<typeof promotionPieceSchema>;

export const colorSchema = z.enum(['white', 'black']);
export type Color = z.infer<typeof colorSchema>;

export const castlingRightSchema = z.enum(['K', 'Q', 'k', 'q']);
export type CastlingRight = z.infer<typeof castlingRightSchema>;

/**
 * A single legal move, as offered to a decision model.
 *
 * The `id` is the only field a model is permitted to choose. It is always a
 * key of the server-generated candidate set.
 */
export const legalMoveSchema = z
  .object({
    id: moveIdSchema,
    san: z.string().min(1).max(32),
    from: squareSchema,
    to: squareSchema,
    piece: pieceSchema,
    promotion: promotionPieceSchema.optional(),
    capture: pieceSchema.optional(),
    /** Standard algebraic move suffixes: `K`, `Q`, `e`, `p`. */
    flags: z
      .array(z.enum(['K', 'Q', 'e', 'p']))
      .max(4)
      .optional(),
  })
  .strict();
export type LegalMove = z.infer<typeof legalMoveSchema>;

/** The position as presented to a decision model. */
export const decisionStateSchema = z
  .object({
    fen: z.string().min(1).max(120),
    turn: colorSchema,
    /** Eight rows of eight characters, rank 8 first. Upper case is White. */
    board: z.array(z.string().regex(/^[prnbqkPRNBQK.]{8}$/)).length(8),
    castling: z.string().regex(/^[KQkq]{0,4}$/),
    enPassant: z.string().regex(/^(-|[a-h][1-8])$/),
    halfmoveClock: z.number().int().min(0).max(500),
    fullmoveNumber: z.number().int().min(1).max(10_000),
    /** A short tail of recent moves for lightweight context. */
    recentSan: z.array(z.string().min(1).max(32)).max(16),
    /**
     * Whether the side to move is currently in check.
     *
     * Optional for compatibility with hand-built fixtures; the rules layer
     * always populates it from the authoritative position.
     */
    inCheck: z.boolean().optional(),
  })
  .strict();
export type DecisionState = z.infer<typeof decisionStateSchema>;

export const decisionInputSchema = z
  .object({
    position: decisionStateSchema,
    legalMoves: z.array(legalMoveSchema).min(1).max(255),
    /** Optional stylistic goal for the model's judgment. */
    style: jevStyleSchema.optional(),
  })
  .strict();
export type DecisionInput = z.infer<typeof decisionInputSchema>;

/**
 * The normalised result of a provider decision.
 *
 * `probabilities` is the provider's distribution over the *candidate set it
 * was given*. It is a statement of the model's preference between legal moves
 * — never a probability of winning the game.
 */
export const decisionResultSchema = z
  .object({
    selectedId: moveIdSchema,
    probabilities: z.record(z.string(), z.number().min(0).max(1)).optional(),
    confidence: z.number().min(0).max(1).optional(),
    provider: z.string().min(1).max(64),
    model: z.string().min(1).max(128),
    latencyMs: z.number().int().min(0).max(120_000),
    inputTokens: z.number().int().min(0).optional(),
  })
  .strict();
export type DecisionResult = z.infer<typeof decisionResultSchema>;

/** How a game ended. */
export const terminationKindSchema = z.enum([
  'checkmate',
  'stalemate',
  'insufficient-material',
  'threefold-repetition',
  'fifty-move-rule',
  'seventy-five-move-rule',
  'fivefold-repetition',
  'resignation',
  'timeout',
  'abandoned',
  'move-limit',
  'budget-exhausted',
]);
export type TerminationKind = z.infer<typeof terminationKindSchema>;

/**
 * `automatic` marks a terminal state the rules end by themselves.
 * Claimable draws (threefold repetition, fifty-move rule) are not automatic:
 * a player must normally claim them, so the application surfaces them as
 * claimable rather than silently ending the game.
 */
export const terminationSchema = z
  .object({
    kind: terminationKindSchema,
    automatic: z.boolean(),
    winner: colorSchema.optional(),
  })
  .strict();
export type Termination = z.infer<typeof terminationSchema>;

export const gameResultSchema = z.enum(['white', 'black', 'draw']);
export type GameResult = z.infer<typeof gameResultSchema>;

/** A compact record of one played move, used for history and PGN export. */
export const playedMoveSchema = z
  .object({
    id: moveIdSchema,
    san: z.string().min(1).max(32),
    from: squareSchema,
    to: squareSchema,
    promotion: promotionPieceSchema.optional(),
  })
  .strict();
export type PlayedMove = z.infer<typeof playedMoveSchema>;
