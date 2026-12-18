/**
 * The private protocol between the Worker and the Durable Object.
 *
 * The Worker authenticates the caller and then hands the Durable Object a
 * request it built itself. These schemas describe that internal payload.
 * They are validated anyway: an internal request that does not match its
 * schema is a bug, and a bug should fail loudly rather than be interpreted
 * generously.
 *
 * The internal request never carries the caller's session token. The Worker
 * has already verified it; the Durable Object receives the *claims* it needs
 * (the session identifier) and mints its own tokens from the keyring.
 */

import { z } from 'zod';
import {
  colorSchema,
  jevStyleSchema,
  moveIdSchema,
  providerIdSchema,
  submittedMoveSchema,
  visitorCredentialSchema,
} from '@jevs-gambit/contracts';

const requestIdSchema = z.string().min(1).max(64);
const identifierSchema = z.string().min(1).max(64);
const idempotencyKeySchema = z.string().min(8).max(128);

/** `POST /internal/create` */
export const createGamePayloadSchema = z
  .object({
    requestId: requestIdSchema,
    gameId: identifierSchema,
    provider: providerIdSchema,
    humanColor: colorSchema,
    style: jevStyleSchema.default('balanced'),
    credential: visitorCredentialSchema.optional(),
  })
  .strict();
export type CreateGamePayload = z.infer<typeof createGamePayloadSchema>;

/** `POST /internal/move` */
export const movePayloadSchema = z
  .object({
    requestId: requestIdSchema,
    gameId: identifierSchema,
    branchId: identifierSchema,
    sessionId: identifierSchema,
    idempotencyKey: idempotencyKeySchema,
    move: submittedMoveSchema,
    credential: visitorCredentialSchema.optional(),
  })
  .strict();
export type MovePayload = z.infer<typeof movePayloadSchema>;

/** `POST /internal/branch` */
export const branchPayloadSchema = z
  .object({
    requestId: requestIdSchema,
    gameId: identifierSchema,
    branchId: identifierSchema,
    sessionId: identifierSchema,
    idempotencyKey: idempotencyKeySchema,
    moveId: moveIdSchema,
  })
  .strict();
export type BranchPayload = z.infer<typeof branchPayloadSchema>;

/** `POST /internal/state` */
export const gameStatePayloadSchema = z
  .object({
    requestId: requestIdSchema,
    gameId: identifierSchema,
    branchId: identifierSchema,
    sessionId: identifierSchema,
  })
  .strict();
export type GameStatePayload = z.infer<typeof gameStatePayloadSchema>;

/** `POST /internal/resign` */
export const resignPayloadSchema = z
  .object({
    requestId: requestIdSchema,
    gameId: identifierSchema,
    branchId: identifierSchema,
    sessionId: identifierSchema,
  })
  .strict();
export type ResignPayload = z.infer<typeof resignPayloadSchema>;
