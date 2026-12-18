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
import { jevStyleSchema } from './style.js';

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

/**
 * The maximum number of branches a single game may hold, `main` included.
 *
 * A game starts with `main`, so a game can be forked eleven times. Every fork
 * keeps its own line of moves and its own decision records, and the branch
 * count is the only thing standing between a client and unbounded per-game
 * state.
 */
export const MAX_GAME_BRANCHES = 12;

/**
 * The maximum number of decision records a game retains.
 *
 * The cap is a retention bound, not a write refusal: the records of the
 * protected branches (the active line) may keep a game above it, and every
 * unprotected record above it is compacted to a distribution-less marker.
 */
export const MAX_DECISION_RECORDS = 256;

/**
 * The maximum number of completed idempotency records a game retains, newest
 * first. In-flight records are never evicted, whatever their age.
 */
export const MAX_COMPLETED_IDEMPOTENCY_RECORDS = 128;

/**
 * How long a completed idempotency record lives, in milliseconds, measured
 * from the moment the request started.
 *
 * A replay arriving after the record is gone is not a replay any more: it is a
 * new request, and it is refused or honoured on its own merits. This is the
 * "replays within the documented window" guarantee.
 */
export const COMPLETED_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

// ── Requests ───────────────────────────────────────────────────────────────

export const createGameRequestSchema = z
  .object({
    provider: providerIdSchema,
    humanColor: colorSchema.default('white'),
    /** Optional play style; the server defaults to `balanced`. */
    style: jevStyleSchema.optional(),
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

/**
 * A resignation.
 *
 * The player gives the game up. There is no move in the body and no
 * idempotency key: a resignation is a statement about the game rather than a
 * request to be replayed, and a second resignation of a game that is already
 * over is refused with `game-over` rather than being repeated.
 *
 * The answer is the ordinary game-state shape, with `status.over` set,
 * `status.result` naming the winner and `status.termination` naming the
 * resignation. The session token rotates, exactly as a move's does: a
 * resignation is a state change.
 */
export const resignRequestSchema = z
  .object({
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64),
    sessionToken: sessionTokenSchema,
  })
  .strict();
export type ResignRequest = z.infer<typeof resignRequestSchema>;

/**
 * The query `GET /api/game` accepts.
 *
 * The query identifies the game and the branch; it no longer authenticates
 * anything. The session token travels only in the `Authorization: Bearer`
 * header (ADR-012, SEC-P2-001): a URL is recorded in browser history, access
 * logs, analytics and traces, and must never name a live credential.
 *
 * A request that still sends `sessionToken` in the query does not match this
 * schema and is refused.
 */
export const gameStateQuerySchema = z
  .object({
    gameId: z.string().min(1).max(64),
    branchId: z.string().min(1).max(64).default('main'),
  })
  .strict();
export type GameStateQuery = z.infer<typeof gameStateQuerySchema>;

/**
 * The Authentication scheme for game-state reads.
 *
 * `GET /api/game` authenticates with `Authorization: Bearer <session-Token>`.
 * The token itself is the same signed capability the move and branch bodies
 * carry; only its transport differs, because a GET has no private body and a
 * query parameter would put the credential in a URL.
 */
export const BEARER_TOKEN_SCHEME = 'bearer';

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
    style: jevStyleSchema,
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
    style: jevStyleSchema,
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
    style: jevStyleSchema,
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
 *
 * The vocabulary is closed. A code that is not listed here does not exist:
 * the server cannot name it, and a body that carries one is refused by
 * `errorResponseSchema` rather than half-understood.
 *
 * The last three codes before `internal-error` are the *lifecycle*
 * refusals — the server saying no on purpose:
 *
 *  - `turn-ambiguous`: the outcome of a model turn could not be determined,
 *    so the turn was neither committed nor retried automatically.
 *  - `game-length-limit`: a move would take a line past the supported ply
 *    count.
 *  - `branch-limit`: creating a branch would pass the supported branch
 *    count.
 *
 * They are ordinary members of the same union as every other code, not a
 * special case: each has a status, a message and a client-side meaning
 * like the rest.
 *
 * **On versioning.** Adding a code to this union is additive and does not
 * change {@link CONTRACT_VERSION}. No request shape changed, no field was
 * removed or retyped, and no existing code changed meaning: a client that
 * knows fewer codes than the server still reads every code it already knew.
 * The three codes above were already on the wire — the contract was the
 * thing that lagged behind the deployed server — so listing them makes the
 * contract match what the server actually sends.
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
  'turn-ambiguous',
  'game-length-limit',
  'branch-limit',
  'internal-error',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/**
 * The error-code vocabulary, as a typed record.
 *
 * The schema above is the runtime source of truth; this record is the
 * compile-time one, and the mapped type ties the two together in both
 * directions: a code added to the schema without a matching entry here is a
 * compile error, and an entry here that the schema does not accept is one
 * too.
 *
 * Each code maps to itself, so `ERROR_CODES['turn-ambiguous']` has the
 * literal type `'turn-ambiguous'` and is a member of {@link ErrorCode}. The
 * server derives its own constants from this record, which is what makes it
 * impossible for the server to emit a code the contract does not accept.
 */
export const ERROR_CODES: { readonly [K in ErrorCode]: K } = {
  'bad-request': 'bad-request',
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  'not-found': 'not-found',
  conflict: 'conflict',
  'payload-too-large': 'payload-too-large',
  'unsupported-media-type': 'unsupported-media-type',
  'rate-limited': 'rate-limited',
  'provider-error': 'provider-error',
  'provider-timeout': 'provider-timeout',
  'provider-unavailable': 'provider-unavailable',
  'provider-not-configured': 'provider-not-configured',
  'illegal-move': 'illegal-move',
  'game-over': 'game-over',
  'invalid-provider-selection': 'invalid-provider-selection',
  'turn-ambiguous': 'turn-ambiguous',
  'game-length-limit': 'game-length-limit',
  'branch-limit': 'branch-limit',
  'internal-error': 'internal-error',
};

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
