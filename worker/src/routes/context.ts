/**
 * The shared plumbing of the HTTP routes.
 *
 * Two jobs live here:
 *
 *  - turning an untrusted request into a validated value, with the contract's
 *    error vocabulary; and
 *  - forwarding an authenticated request to the Durable Object that owns
 *    the game.
 *
 * The Durable Object is addressed by name, and the name is the game id, so
 * there is no directory of games anywhere: the binding is the directory.
 */

import type { z } from 'zod';
import { MAX_REQUEST_BYTES } from '@jevs-gambit/contracts';

import {
  RequestRejected,
  SessionTokenError,
  parseBody,
  readJsonBody,
  type SessionClaims,
} from '../security/index.js';
import type { WorkerEnv } from '../env.js';
import type { ProviderRegistry } from '../providers/index.js';
import { GameError } from '../game/errors.js';
import { providerRegistryFor } from '../services/provider.js';
import { createSessionTokens, type SessionTokens } from '../services/session.js';

/** Everything the routes need. */
export interface AppServices {
  readonly env: WorkerEnv;
  readonly registry: ProviderRegistry;
  readonly tokens: SessionTokens;
}

const services = new WeakMap<object, AppServices>();

/** The services for an environment, built once. */
export function createServices(env: WorkerEnv): AppServices {
  const existing = services.get(env);
  if (existing !== undefined) {
    return existing;
  }
  const created: AppServices = {
    env,
    registry: providerRegistryFor(env),
    tokens: createSessionTokens(env),
  };
  services.set(env, created);
  return created;
}

/** The error code for a request the trust boundary refused. */
function rejectionCode(
  reason: RequestRejected['reason'],
): 'bad-request' | 'payload-too-large' | 'unsupported-media-type' {
  switch (reason) {
    case 'payload-too-large':
      return 'payload-too-large';
    case 'unsupported-media-type':
      return 'unsupported-media-type';
    case 'malformed-json':
      return 'bad-request';
    case 'invalid-shape':
      return 'bad-request';
  }
}

/** The message for a request the trust boundary refused. */
function rejectionMessage(reason: RequestRejected['reason']): string {
  switch (reason) {
    case 'payload-too-large':
      return 'The request body is too large.';
    case 'unsupported-media-type':
      return 'The request body must be JSON.';
    case 'malformed-json':
      return 'The request body was not valid JSON.';
    case 'invalid-shape':
      return 'The request did not match the expected shape.';
  }
}

/** Reads a JSON request body, enforcing the size and content-type limits. */
export async function readRequestBody(request: Request): Promise<unknown> {
  try {
    return await readJsonBody(request, MAX_REQUEST_BYTES);
  } catch (error: unknown) {
    if (error instanceof RequestRejected) {
      throw new GameError(rejectionCode(error.reason), rejectionMessage(error.reason));
    }
    throw error;
  }
}

/** Validates a request body against a contract schema. */
export function parseRequestBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  try {
    return parseBody(schema, body);
  } catch (error: unknown) {
    if (error instanceof RequestRejected) {
      throw new GameError('bad-request', 'The request body failed validation.');
    }
    throw error;
  }
}

/** Validates the query string of a request. */
export function parseRequestQuery<T extends z.ZodType>(
  schema: T,
  params: URLSearchParams,
): z.infer<T> {
  const source: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    source[key] = value;
  }
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new GameError('bad-request', 'The request query did not match the expected shape.');
  }
  return parsed.data;
}

/**
 * Verifies a session token.
 *
 * Every failure — malformed, unknown key, bad signature, expired — is the
 * same answer to the client: the session is not valid.
 */
export async function verifySession(
  appServices: AppServices,
  token: string,
): Promise<SessionClaims> {
  try {
    return await appServices.tokens.verify(token);
  } catch (error: unknown) {
    if (error instanceof SessionTokenError) {
      throw new GameError('unauthorized', 'The session token is missing, expired or invalid.');
    }
    throw error;
  }
}

/**
 * Reads the bearer credential from the `Authorization` header.
 *
 * `GET /api/game` no longer accepts the session token as a query parameter
 * (ADR-012, SEC-P2-001): a URL — with its query string — is copied by browser
 * history, proxied access logs, analytics and traces, none of which the
 * application controls. The header is the transport for a bearer credential
 * attached to a GET, and `gameId` / `branchId` stay in the query because they
 * *identify*, they do not *authenticate*.
 *
 * The header never reaches a log: `logEvent` writes a closed field set, and
 * the request log carries only `url.pathname`. The returned value flows
 * straight into {@link verifySession} and is discarded.
 *
 * @returns the credential the header names, or `undefined` when the header is
 * absent, names another scheme, or is not a single token — all of which the
 * route answers with the same 401 the session layer produces for an invalid
 * token.
 */
export function readBearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  if (header === null) {
    return undefined;
  }

  // The scheme is matched case-insensitively, as RFC 9110 §11.1 requires; the
  // value must be exactly one token, so a credential cannot hide extra data.
  const separator = header.indexOf(' ');
  if (separator < 1) {
    return undefined;
  }
  const scheme = header.slice(0, separator).trim().toLowerCase();
  if (scheme !== 'bearer') {
    return undefined;
  }
  const token = header.slice(separator + 1).trim();
  if (token === '' || /\s/.test(token)) {
    return undefined;
  }
  return token;
}

export const VISITOR_COOKIE_NAME = '__jg_visitor';

/** Reads the server-set visitor id from the request's cookie header. */
export function readVisitorId(request: Request): string | undefined {
  const header = request.headers.get('cookie');
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    const name = trimmed.slice(0, separator).trim();
    if (name !== VISITOR_COOKIE_NAME) continue;
    const value = trimmed.slice(separator + 1).trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      return undefined;
    }
    return value;
  }
  return undefined;
}

/** Builds the `Set-Cookie` header value for a freshly minted visitor id. */
export function visitorCookieHeader(id: string): string {
  return `${VISITOR_COOKIE_NAME}=${id}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=31536000`;
}

/**
 * Marks a response `Cache-Control: no-store`.
 *
 * Every endpoint that carries a session token, or whose answer depends on
 * one, must not be cached anywhere: a stored copy would outlive the request,
 * leak the session through a shared cache, and be replayed long after the
 * token expired. The game Durable Object already emits this header on its
 * JSON responses; this pins it again at the route boundary so the guarantee
 * holds even if an internal builder changes.
 *
 * The response from a Durable Object may carry immutable headers, so the
 * header is set on a fresh response built around the same body and status
 * rather than on the received one.
 */
export function withNoStore(response: Response): Response {
  if (response.headers.get('cache-control') === 'no-store') {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Checks that the token is for the game and branch the request names.
 *
 * A token is bound to one game and one branch. A request that names a
 * different game or branch than its token is refused: without this check a
 * valid token for one game could be replayed against another.
 */
export function assertTokenScope(claims: SessionClaims, gameId: string, branchId: string): void {
  if (claims.gameId !== gameId || claims.branchId !== branchId) {
    throw new GameError('unauthorized', 'The session token is not valid for this game or branch.');
  }
}

/** Forwards an authenticated request to the Durable Object that owns a game. */
export async function forwardToGame(
  appServices: AppServices,
  path: string,
  payload: unknown,
  signal: AbortSignal,
): Promise<Response> {
  const namespace = appServices.env.GAME_STATE;
  if (namespace === undefined) {
    throw new GameError('internal-error', 'The game service is not available.');
  }
  const gameId = (payload as { readonly gameId?: string }).gameId;
  if (gameId === undefined) {
    throw new GameError('internal-error', 'The game identifier was missing.');
  }

  const stub = namespace.get(namespace.idFromName(gameId));
  const response = await stub.fetch(`https://game.internal${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return response;
}
