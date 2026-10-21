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
