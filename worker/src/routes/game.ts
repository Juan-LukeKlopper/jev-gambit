/**
 * `POST /api/game` and `GET /api/game`.
 *
 * Creating a game is the only endpoint that talks to a provider directly
 * through the Durable Object: when the human plays Black, the model has to
 * open the game before the human can move, and the browser only ever
 * submits the human's moves.
 */

import { createGameRequestSchema, gameStateQuerySchema } from '@jevs-gambit/contracts';

import { GameError } from '../game/errors.js';
import { newGameId } from '../game/ids.js';
import {
  assertTokenScope,
  forwardToGame,
  parseRequestBody,
  parseRequestQuery,
  readBearerToken,
  readRequestBody,
  readVisitorId,
  verifySession,
  visitorCookieHeader,
  withNoStore,
  type AppServices,
} from './context.js';
import {
  admitCreateGame,
  mintVisitorId,
  releaseCreateGame,
} from '../security/create-game-limiter.js';

/** `POST /api/game` — create a game. */
export async function createGameRoute(
  appServices: AppServices,
  request: Request,
  requestId: string,
): Promise<Response> {
  const body = await readRequestBody(request);
  const parsed = parseRequestBody(createGameRequestSchema, body);

  // Visitor identity comes from a server-set cookie, never from a client
  // supplied address header (which is spoofable).
  //
  // A request that carries no cookie is given **its own** identity for this
  // admission decision. There is no shared "anonymous" bucket: a shared
  // bucket is a shared resource, so a client that fills it would lock every
  // other cookieless client out of the deployment until the entries expire.
  // The minted id is the one that is charged, and the same id is handed back
  // in the `Set-Cookie` header below, so a client that accepts cookies is a
  // stable visitor from its next request onwards.
  //
  // The consequence is accepted rather than hidden: a client that discards
  // cookies can evade the *per-visitor* caps. The *global* caps and the
  // platform rate-limit binding are the real bound on abuse.
  const presentedVisitorId = readVisitorId(request);
  const visitorId = presentedVisitorId ?? mintVisitorId();

  const gameId = newGameId();
  const admission = await admitCreateGame(appServices.env, { visitorId, gameId });
  if (!admission.allowed) {
    throw new GameError(
      'rate-limited',
      'Too many game creation requests. Please try again later.',
      `create-game-limited: ${admission.reason ?? 'unknown'}`,
    );
  }

  const payload = {
    requestId,
    gameId,
    provider: parsed.provider,
    humanColor: parsed.humanColor,
    ...(parsed.style === undefined ? {} : { style: parsed.style }),
    ...(parsed.credential === undefined ? {} : { credential: parsed.credential }),
  };

  // The response carries a fresh session token; it must never be cached.
  let response: Response;
  try {
    response = await forwardToGame(appServices, '/internal/create', payload, request.signal);
  } catch (error: unknown) {
    // The creation never produced a game, so the admission slot would be
    // held for the whole TTL. Give it back before the failure is reported.
    await releaseCreateGame(appServices.env, gameId);
    throw error;
  }

  // Release the admission slot when creation failed, or when the game is
  // already terminal (so completed games do not count against the active cap).
  let shouldRelease = !response.ok;
  try {
    const clone = response.clone();
    const json = await clone.json<{ readonly status?: { readonly over?: boolean } }>();
    if (json?.status?.over === true) shouldRelease = true;
  } catch {
    // Body was not JSON or already consumed; leave the slot as-is (TTL sweep).
  }
  if (shouldRelease) {
    await releaseCreateGame(appServices.env, gameId);
  }

  let final = withNoStore(response);

  // Mint a visitor cookie for clients that did not present one. The cookie is
  // random, HttpOnly, SameSite=Lax and carries no PII; it is never placed in
  // a URL. It carries the same id the request was charged to, so the client's
  // own quota follows it from one request to the next.
  if (presentedVisitorId === undefined) {
    const headers = new Headers(final.headers);
    headers.append('set-cookie', visitorCookieHeader(visitorId));
    final = new Response(final.body, {
      status: final.status,
      statusText: final.statusText,
      headers,
    });
  }

  return final;
}

/** `GET /api/game` — the current state of a branch. */
export async function gameStateRoute(
  appServices: AppServices,
  request: Request,
  url: URL,
  requestId: string,
): Promise<Response> {
  // The query identifies; the header authenticates (ADR-012). The contract
  // schema is strict, so a request that still puts `sessionToken` in the
  // query is refused here with a request error rather than being honoured.
  const query = parseRequestQuery(gameStateQuerySchema, url.searchParams);
  const token = readBearerToken(request);
  if (token === undefined) {
    // A missing or malformed Authorization header is exactly as good as an
    // expired or forged token: the session is not valid.
    throw new GameError('unauthorized', 'The session token is missing, expired or invalid.');
  }
  const claims = await verifySession(appServices, token);
  assertTokenScope(claims, query.gameId, query.branchId);

  const payload = {
    requestId,
    gameId: query.gameId,
    branchId: query.branchId,
    sessionId: claims.sessionId,
  };

  // The response carries a live session token, so no intermediate cache may
  // keep it. Pinned here even though the Durable Object also sets it.
  return withNoStore(await forwardToGame(appServices, '/internal/state', payload, request.signal));
}
