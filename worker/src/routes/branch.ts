/**
 * `POST /api/branch` - "what else would you have played?".
 *
 * The route authenticates and forwards. The Durable Object does the work,
 * and it does it without calling the provider: the alternatives the model
 * considered are already on disk, so a branch costs no money and no
 * latency.
 */

import { branchRequestSchema } from '@jevs-gambit/contracts';

import {
  assertTokenScope,
  forwardToGame,
  parseRequestBody,
  readRequestBody,
  verifySession,
  withNoStore,
  type AppServices,
} from './context.js';

/** `POST /api/branch` */
export async function branchRoute(
  appServices: AppServices,
  request: Request,
  requestId: string,
): Promise<Response> {
  const body = await readRequestBody(request);
  const parsed = parseRequestBody(branchRequestSchema, body);

  const claims = await verifySession(appServices, parsed.sessionToken);
  assertTokenScope(claims, parsed.gameId, parsed.branchId);

  const payload = {
    requestId,
    gameId: parsed.gameId,
    branchId: parsed.branchId,
    sessionId: claims.sessionId,
    idempotencyKey: parsed.idempotencyKey,
    moveId: parsed.moveId,
  };

  // The response carries a fresh token for the new branch; never cached.
  return withNoStore(await forwardToGame(appServices, '/internal/branch', payload, request.signal));
}
