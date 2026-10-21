/**
 * `POST /api/game` and `GET /api/game`.
 *
 * Creating a game is the only endpoint that talks to a provider directly
 * through the Durable Object: when the human plays Black, the model has to
 * open the game before the human can move, and the browser only ever
 * submits the human's moves.
 */

import { createGameRequestSchema, gameStateQuerySchema } from '@jevs-gambit/contracts';

import { newGameId } from '../game/ids.js';
import {
  assertTokenScope,
  forwardToGame,
  parseRequestBody,
  parseRequestQuery,
  readRequestBody,
  verifySession,
  type AppServices,
} from './context.js';

/** `POST /api/game` — create a game. */
export async function createGameRoute(
  appServices: AppServices,
  request: Request,
  requestId: string,
): Promise<Response> {
  const body = await readRequestBody(request);
  const parsed = parseRequestBody(createGameRequestSchema, body);

  const gameId = newGameId();
  const payload = {
    requestId,
    gameId,
    provider: parsed.provider,
    humanColor: parsed.humanColor,
    ...(parsed.credential === undefined ? {} : { credential: parsed.credential }),
  };

  return forwardToGame(appServices, '/internal/create', payload, request.signal);
}

/** `GET /api/game` — the current state of a branch. */
export async function gameStateRoute(
  appServices: AppServices,
  request: Request,
  url: URL,
  requestId: string,
): Promise<Response> {
  const query = parseRequestQuery(gameStateQuerySchema, url.searchParams);
  const claims = await verifySession(appServices, query.sessionToken);
  assertTokenScope(claims, query.gameId, query.branchId);

  const payload = {
    requestId,
    gameId: query.gameId,
    branchId: query.branchId,
    sessionId: claims.sessionId,
  };

  return forwardToGame(appServices, '/internal/state', payload, request.signal);
}
