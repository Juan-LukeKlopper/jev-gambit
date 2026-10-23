/**
 * `POST /api/move` — play the human's move and receive the model's reply.
 *
 * The route authenticates and forwards. It does not decide anything: the
 * Durable Object owns the position, the candidate set, the budget and the
 * idempotency record.
 */

import { moveRequestSchema } from '@jevs-gambit/contracts';

import {
  assertTokenScope,
  forwardToGame,
  parseRequestBody,
  readRequestBody,
  verifySession,
  withNoStore,
  type AppServices,
} from './context.js';
import { releaseCreateGame } from '../security/create-game-limiter.js';

/** `POST /api/move` */
export async function moveRoute(
  appServices: AppServices,
  request: Request,
  requestId: string,
): Promise<Response> {
  const body = await readRequestBody(request);
  const parsed = parseRequestBody(moveRequestSchema, body);

  const claims = await verifySession(appServices, parsed.sessionToken);
  assertTokenScope(claims, parsed.gameId, parsed.branchId);

  const payload = {
    requestId,
    gameId: parsed.gameId,
    branchId: parsed.branchId,
    sessionId: claims.sessionId,
    idempotencyKey: parsed.idempotencyKey,
    move: parsed.move,
    ...(parsed.credential === undefined ? {} : { credential: parsed.credential }),
  };

  // The response carries a rotated session token; it must never be cached.
  const response = await forwardToGame(appServices, '/internal/move', payload, request.signal);

  // Release the game from the active-game cap once it is terminal, so a
  // completed game stops counting against its visitor's limit.
  try {
    const clone = response.clone();
    const json = await clone.json<{ readonly status?: { readonly over?: boolean } }>();
    if (json?.status?.over === true) {
      await releaseCreateGame(appServices.env, parsed.gameId);
    }
  } catch {
    // Best effort; the TTL sweep covers the rest.
  }

  return withNoStore(response);
}
