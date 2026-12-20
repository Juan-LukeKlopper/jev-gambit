/**
 * `POST /api/resign` - give the game up.
 *
 * The route authenticates and forwards, exactly as the move and branch
 * routes do. A resignation costs nothing: there is no model to consult, so
 * there is no provider call to make, no inference to pay for and no budget to
 * spend. It is a statement about the game, and the Durable Object records it.
 */

import { resignRequestSchema } from '@jevs-gambit/contracts';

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

/** `POST /api/resign` */
export async function resignRoute(
  appServices: AppServices,
  request: Request,
  requestId: string,
): Promise<Response> {
  const body = await readRequestBody(request);
  const parsed = parseRequestBody(resignRequestSchema, body);

  // The token is scoped to one game and one branch: a token minted for
  // another game or another branch may not act on this one. This is the same
  // check the move path makes.
  const claims = await verifySession(appServices, parsed.sessionToken);
  assertTokenScope(claims, parsed.gameId, parsed.branchId);

  const payload = {
    requestId,
    gameId: parsed.gameId,
    branchId: parsed.branchId,
    sessionId: claims.sessionId,
  };

  const response = await forwardToGame(appServices, '/internal/resign', payload, request.signal);

  // A resigned game is over, so it stops counting against the visitor's
  // active-game cap.
  try {
    const clone = response.clone();
    const json = await clone.json<{ readonly status?: { readonly over?: boolean } }>();
    if (json?.status?.over === true) {
      await releaseCreateGame(appServices.env, parsed.gameId);
    }
  } catch {
    // Best effort; the TTL sweep covers the rest.
  }

  // The response carries a rotated session token; it must never be cached.
  return withNoStore(response);
}
