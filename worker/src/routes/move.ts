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
  type AppServices,
} from './context.js';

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

  return forwardToGame(appServices, '/internal/move', payload, request.signal);
}
