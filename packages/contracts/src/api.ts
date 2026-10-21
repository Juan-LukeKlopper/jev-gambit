/**
 * HTTP API contracts.
 *
 * Every request and response crossing the network boundary is validated with
 * these schemas on the server, and the client validates responses with the
 * same schemas. A schema mismatch is a bug on one side or the other; both
 * sides fail loudly rather than guessing.
 */

import { z } from 'zod';
import {
  CONTRACT_VERSION,
  colorSchema,
  legalMoveSchema,
  moveIdSchema,
  playedMoveSchema,
  promotionPieceSchema,
  squareSchema,
  terminationSchema,
} from './chess.js';
import { providerIdSchema, visitorCredentialSchema } from './decision.js';

export { CONTRACT_VERSION };

/**
 * The session token, as the client sees it.
 *
 * The token is signed, names one game, one branch and one browser session,
 * and expires. It is re-minted on every response, so an active session stays
 * alive while an abandoned one runs out.
 *
 * The **session identifier** it carries is fixed for the life of the game.
 * An earlier token therefore keeps working until it expires; what bounds a
 * token is its scope — another game, or another branch of the same game, is
 * refused — and its expiry.
 *
 * A *repeat* of a request is answered from the idempotency record rather
 * than recomputed, and carries a freshly re-minted token. A client whose
 * response was lost in transit has to be able to carry on, and the provider
 * must not be called twice for one move.
 */
export const sessionTokenSchema = z.string().min(16).max(4096);

/** Maximum accepted request body size, in bytes. */
export const MAX_REQUEST_BYTES = 16 * 1024;

/** Maximum plies retained for a single game line. */
export const MAX_GAME_PLIES = 400;

// ── Requests ───────────────────────────────────────────────────────────────

export const createGameRequestSchema = z
  .object({
    provider: providerIdSchema,
    humanColor: colorSchema.default('white'),
    /** Optional visitor credential for a BYOK session. */
    credential: visitorCredentialSchema.optional(),
  })
  .strict();
export type CreateGameRequest = z.infer<typeof createGameRequestSchema>;

/**
 * A player's move.
 *
 * `promotion` is required when the move is a pawn reaching the last rank; the
 * browser sends it explicitly so the server never has to guess.
 */
export const submittedMoveSchema = z
  .object({
    from: squareSchema,
    to: squareSchema,
    promotion: promotionPieceSchema.optional(),
  })
  .strict();
export type SubmittedMove = z.infer<typeof submittedMoveSchema>;

export const moveRequestSchema = z
  .object({
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    sessionToken: sessionTokenSchema,
    move: submittedMoveSchema,
    /**
     * Client-generated idempotency key. A repeated request with the same key
     * returns the original result without triggering another provider call.
     */
    idempotencyKey: z.string().min(8).max(128),
    /** Optional visitor credential for a BYOK session. */
    credential: visitorCredentialSchema.optional(),
  })
  .strict();
export type MoveRequest = z.infer<typeof moveRequestSchema>;

export const branchRequestSchema = z
  .object({
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    sessionToken: sessionTokenSchema,
    /** The alternative move to branch from, e.g. `e7e5`. */
    moveId: moveIdSchema,
    /** Idempotency key, as for {@link moveRequestSchema}. */
    idempotencyKey: z.string().min(8).max(128),
    credential: visitorCredentialSchema.optional(),
  })
  .strict();
export type BranchRequest = z.infer<typeof branchRequestSchema>;

export const gameStateQuerySchema = z
  .object({
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64).default('main'),
    sessionToken: sessionTokenSchema,
  })
  .strict();
export type GameStateQuery = z.infer<typeof gameStateQuerySchema>;

// ── Responses ──────────────────────────────────────────────────────────────

/** An alternative the model considered but did not play. */
export const alternativeSchema = z
  .object({
    id: moveIdSchema,
    san: z.string().min(1).max(32),
    /** Model preference for this candidate. Not a probability of winning. */
    probability: z.number().min(0).max(1),
  })
  .strict();
export type Alternative = z.infer<typeof alternativeSchema>;

/** The model's decision for one turn, in normalised form. */
export const decisionSummarySchema = z
  .object({
    provider: providerIdSchema,
    model: z.string().min(1).max(128),
    selectedId: moveIdSchema,
    confidence: z.number().min(0).max(1).optional(),
    /** Ranked alternatives, highest preference first. */
    alternatives: z.array(alternativeSchema).max(64),
    latencyMs: z.number().int().min(0),
    inputTokens: z.number().int().min(0).optional(),
    /** False when the provider returned no distribution. */
    hasProbabilities: z.boolean(),
  })
  .strict();
export type DecisionSummary = z.infer<typeof decisionSummarySchema>;

export const gameStatusSchema = z
  .object({
    over: z.boolean(),
    result: z.enum(['white', 'black', 'draw']).optional(),
    termination: terminationSchema.optional(),
    /** Draws a player may claim rather than automatic terminations. */
    claimable: z
      .object({
        threefoldRepetition: z.boolean(),
        fiftyMoveRule: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type GameStatus = z.infer<typeof gameStatusSchema>;

export const createGameResponseSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    sessionToken: sessionTokenSchema,
    provider: providerIdSchema,
    humanColor: colorSchema,
    fen: z.string().min(1).max(120),
    turn: colorSchema,
    legalMoves: z.array(legalMoveSchema).max(255),
    status: gameStatusSchema,
  })
  .strict();
export type CreateGameResponse = z.infer<typeof createGameResponseSchema>;

export const moveResponseSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    /** Session token, rotated on every state change. */
    sessionToken: sessionTokenSchema,
    ply: z.number().int().min(0).max(MAX_GAME_PLIES),
    fen: z.string().min(1).max(120),
    turn: colorSchema,
    /** Every move played on this line, oldest first. */
    history: z.array(playedMoveSchema).max(MAX_GAME_PLIES),
    /** The complete legal move set for the resulting position. */
    legalMoves: z.array(legalMoveSchema).max(255),
    humanMove: playedMoveSchema,
    modelMove: playedMoveSchema.nullable(),
    decision: decisionSummarySchema.nullable(),
    /** Alternatives available at the last decision point. */
    alternatives: z.array(alternativeSchema).max(64),
    status: gameStatusSchema,
    timing: z.object({
      decisionMs: z.number().int().min(0),
      totalMs: z.number().int().min(0),
    }),
  })
  .strict();
export type MoveResponse = z.infer<typeof moveResponseSchema>;

export const branchResponseSchema = moveResponseSchema;
export type BranchResponse = z.infer<typeof branchResponseSchema>;

export const gameStateResponseSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    sessionToken: sessionTokenSchema,
    ply: z.number().int().min(0).max(MAX_GAME_PLIES),
    fen: z.string().min(1).max(120),
    turn: colorSchema,
    history: z.array(playedMoveSchema).max(MAX_GAME_PLIES),
    legalMoves: z.array(legalMoveSchema).max(255),
    status: gameStatusSchema,
  })
  .strict();
export type GameStateResponse = z.infer<typeof gameStateResponseSchema>;

export const providerDescriptorSchema = z
  .object({
    id: providerIdSchema,
    label: z.string().min(1).max(64),
    supportsProbabilities: z.boolean(),
    supportsByok: z.boolean(),
    requiresAccountId: z.boolean(),
    models: z.array(z.string().min(1).max(128)),
    billable: z.boolean(),
    /** True when this deployment can actually reach the provider. */
    configured: z.boolean(),
  })
  .strict();
export type ProviderDescriptor = z.infer<typeof providerDescriptorSchema>;

export const providersResponseSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    providers: z.array(providerDescriptorSchema).max(16),
    /** True when the deployment has no billable credentials configured. */
    demoMode: z.boolean(),
  })
  .strict();
export type ProvidersResponse = z.infer<typeof providersResponseSchema>;

// ── Errors ─────────────────────────────────────────────────────────────────

/**
 * Structured, non-secret error codes returned to the client.
 *
 * These are stable identifiers. The human-readable message is safe to show
 * to a user; the detail attached for server-side logs never crosses the wire.
 */
export const errorCodeSchema = z.enum([
  'bad-request',
  'unauthorized',
  'forbidden',
  'not-found',
  'conflict',
  'payload-too-large',
  'unsupported-media-type',
  'rate-limited',
  'provider-error',
  'provider-timeout',
  'provider-unavailable',
  'provider-not-configured',
  'illegal-move',
  'game-over',
  'invalid-provider-selection',
  'internal-error',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    error: z.object({
      code: errorCodeSchema,
      message: z.string().min(1).max(400),
      requestId: z.string().min(1).max(64),
    }),
  })
  .strict();
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
