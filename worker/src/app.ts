/**
 * The application: routing, validation, authentication and telemetry.
 *
 * The Worker is the edge of the trust boundary. It does four things:
 *
 *  - it gives every request an identifier, so that an error on the wire can
 *    be tied to a line in the log;
 *  - it refuses requests that are too large, of the wrong content type, or
 *    from an origin that is not allowed;
 *  - it authenticates the caller and forwards the request to the Durable
 *    Object that owns the game;
 *  - it maps every failure onto the contract's error vocabulary, and logs
 *    one structured line per request.
 *
 * It decides nothing about the game. That belongs to the Durable Object.
 */

import { assertAllowedOrigin, RequestRejected, withSecurityHeaders } from './security/index.js';
import type { WorkerEnv } from './env.js';
import { GameError } from './game/errors.js';
import { errorResponseFor, jsonError } from './services/errors.js';
import { logEvent } from './services/log.js';
import { branchRoute } from './routes/branch.js';
import { createServices, type AppServices } from './routes/context.js';
import { createGameRoute, gameStateRoute } from './routes/game.js';
import { healthRoute } from './routes/health.js';
import { moveRoute } from './routes/move.js';
import { providersRoute } from './routes/providers.js';
import { resignRoute } from './routes/resign.js';
import { matchRoute } from './routes/router.js';

/** The Worker application. */
export interface App {
  fetch(request: Request, ctx: ExecutionContext): Promise<Response>;
}

/**
 * The environment variable that lists additional allowed origins.
 *
 * It is read structurally because `WorkerEnv` does not declare it: the
 * environment contract is owned elsewhere and adding a field to it is not
 * this module's decision.
 */
interface OriginEnvironment {
  readonly ALLOWED_ORIGINS?: string | undefined;
}

/** Creates the application for an environment. */
export function createApp(env: WorkerEnv): App {
  const appServices = createServices(env);

  return {
    async fetch(request: Request, _ctx: ExecutionContext): Promise<Response> {
      const requestId = crypto.randomUUID();
      const startedAt = Date.now();
      const url = new URL(request.url);

      let response: Response;
      try {
        response = await handleRequest(appServices, request, url, requestId);
      } catch (error: unknown) {
        response = errorResponseFor(error, requestId);
      }

      const secured = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      withSecurityHeaders(secured.headers);

      logEvent({
        event: 'request',
        requestId,
        method: request.method,
        path: url.pathname,
        status: secured.status,
        durationMs: Date.now() - startedAt,
      });

      return secured;
    },
  };
}

/** Routes one request. */
async function handleRequest(
  appServices: AppServices,
  request: Request,
  url: URL,
  requestId: string,
): Promise<Response> {
  const match = matchRoute(request.method, url.pathname);
  if (match.kind === 'not-found') {
    return jsonError('not-found', 'No such endpoint.', requestId);
  }
  if (match.kind === 'method-not-allowed') {
    return jsonError('bad-request', 'That method is not allowed on this endpoint.', requestId, 405);
  }

  try {
    assertAllowedOrigin(request, allowedOrigins(appServices.env, url));
  } catch (error: unknown) {
    if (error instanceof RequestRejected) {
      return jsonError('forbidden', 'This request origin is not allowed.', requestId);
    }
    throw error;
  }

  switch (match.route) {
    case 'health':
      return healthRoute(appServices);
    case 'providers':
      return providersRoute(appServices);
    case 'createGame':
      return createGameRoute(appServices, request, requestId);
    case 'gameState':
      return gameStateRoute(appServices, request, url, requestId);
    case 'move':
      return moveRoute(appServices, request, requestId);
    case 'branch':
      return branchRoute(appServices, request, requestId);
    case 'resign':
      return resignRoute(appServices, request, requestId);
  }
}

/**
 * The origins a request may come from.
 *
 * By default only the request's own origin is allowed, which is what a
 * same-origin deployment needs. `ALLOWED_ORIGINS` adds explicit origins for
 * local development against a separate front end.
 */
function allowedOrigins(env: WorkerEnv, url: URL): string[] {
  const origins: string[] = [url.origin];
  const configured = (env as WorkerEnv & OriginEnvironment).ALLOWED_ORIGINS;
  if (configured !== undefined) {
    for (const entry of configured.split(',')) {
      const trimmed = entry.trim();
      if (trimmed !== '' && !origins.includes(trimmed)) {
        origins.push(trimmed);
      }
    }
  }
  return origins;
}

export { GameError };
