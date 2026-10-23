/**
 * The Worker entry point.
 *
 * The Durable Object class must be exported from this module: `wrangler`
 * looks for it here when it builds the bundle, and `wrangler dev` or
 * `wrangler deploy` fails if it cannot find it.
 */

import { createApp } from './app.js';
import type { WorkerEnv } from './env.js';

export { GameSession } from './game/session.js';
export { InferenceGuard } from './security/inference-guard.js';
export { CreateGameLimiter } from './security/create-game-limiter.js';
export { createApp } from './app.js';
export type { App } from './app.js';

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    return createApp(env).fetch(request, ctx);
  },
};
