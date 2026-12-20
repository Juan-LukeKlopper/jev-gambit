/**
 * Bounding for anonymous game creation (SEC-P2-005).
 *
 * ## The identity model
 *
 * A visitor is a server-set cookie (`__jg_visitor`), never a client-supplied
 * address header, which is spoofable. A request that arrives **without** that
 * cookie is given **its own** identity for its admission decision: the
 * request is charged to a bucket that nobody else shares, and the same id is
 * handed back in the `Set-Cookie` header, so a client that accepts cookies
 * becomes a stable visitor from its next request onwards.
 *
 * There is deliberately **no shared "anonymous" bucket**. A shared bucket is a
 * shared *resource*: one client that fills it locks every other cookieless
 * client out of the deployment until the entries expire. That is not a
 * hypothetical - it is what the first implementation of this limiter did, and
 * it turned the abuse control into a denial-of-service vector aimed at the
 * deployment's own users (a privacy-conscious visitor whose browser blocks
 * cookies shared one bucket with every other cookieless visitor on the
 * internet, so eight games locked out everybody for 24 hours).
 *
 * The price of that choice is stated plainly rather than hidden: **a client
 * that discards cookies can evade the per-visitor caps.** What still bounds
 * such a client is the *global* rate cap, the *global* active cap and the
 * platform rate-limit binding. Those are the real bounds on abuse. The
 * per-visitor caps are a refinement that applies to clients that accept the
 * cookie, which is the normal case.
 *
 * ## The split that must not move
 *
 * The create-game limiter is **fail-open**: an unreachable Durable Object or
 * a missing binding must not take the product down. The billable inference
 * guard is **fail-closed** and is a different module entirely.
 *
 * The state lives in a Durable Object, not in a Worker isolate, so it is
 * shared by every instance of the Worker.
 */

import { readNumber, type WorkerEnv } from '../env.js';

export const CREATE_GAME_LIMITER_STATE_KEY = 'create-game-limiter-state';
export const CREATE_GAME_LIMITER_OBJECT_NAME = 'global';
export const CREATE_GAME_LIMITER_ORIGIN = 'https://create-game-limiter.internal';

export const DEFAULT_CREATE_GAME_RATE_WINDOW_SECONDS = 600;
export const DEFAULT_CREATE_GAME_RATE_PER_VISITOR = 30;
export const DEFAULT_CREATE_GAME_RATE_GLOBAL = 300;
export const DEFAULT_CREATE_GAME_ACTIVE_CAP_PER_VISITOR = 8;
export const DEFAULT_CREATE_GAME_ACTIVE_CAP_GLOBAL = 10_000;
export const DEFAULT_CREATE_GAME_ACTIVE_TTL_HOURS = 24;

export interface CreateGameLimiterVisitor {
  readonly windowStartedAt: number;
  readonly requests: number;
}

export interface CreateGameActiveGame {
  readonly visitorId: string;
  readonly expiresAt: number;
}

export interface CreateGameLimiterState {
  readonly windowStartedAt: number;
  readonly globalRequests: number;
  readonly visitors: Readonly<Record<string, CreateGameLimiterVisitor>>;
  readonly activeGames: Readonly<Record<string, CreateGameActiveGame>>;
}

export interface CreateGameLimiterLimits {
  readonly windowMs: number;
  readonly perVisitorRequests: number;
  readonly globalRequests: number;
  readonly perVisitorActive: number;
  readonly globalActive: number;
  readonly activeTtlMs: number;
}

/**
 * Mints a fresh visitor id.
 *
 * This is the identity a request without a visitor cookie is charged to. It
 * is random, carries no PII, and is never derived from anything the client
 * supplied - a client that supplies its own identity can mint as many as it
 * likes, which is why the *global* caps, not this id, are the real bound.
 */
export function mintVisitorId(): string {
  return crypto.randomUUID();
}

export function initialCreateGameLimiterState(now: number = Date.now()): CreateGameLimiterState {
  return {
    windowStartedAt: now,
    globalRequests: 0,
    visitors: {},
    activeGames: {},
  };
}

export function readCreateGameLimiterLimits(env: WorkerEnv): CreateGameLimiterLimits {
  const windowSeconds = readNumber(
    env.CREATE_GAME_RATE_WINDOW_SECONDS,
    DEFAULT_CREATE_GAME_RATE_WINDOW_SECONDS,
    {
      min: 10,
      max: 86_400,
    },
  );
  const ttlHours = readNumber(
    env.CREATE_GAME_ACTIVE_TTL_HOURS,
    DEFAULT_CREATE_GAME_ACTIVE_TTL_HOURS,
    {
      min: 1,
      max: 24 * 365,
    },
  );
  return {
    windowMs: windowSeconds * 1000,
    perVisitorRequests: readNumber(
      env.CREATE_GAME_RATE_LIMIT_PER_VISITOR,
      DEFAULT_CREATE_GAME_RATE_PER_VISITOR,
      {
        min: 1,
        max: 1_000_000,
      },
    ),
    globalRequests: readNumber(env.CREATE_GAME_RATE_LIMIT_GLOBAL, DEFAULT_CREATE_GAME_RATE_GLOBAL, {
      min: 1,
      max: 1_000_000,
    }),
    perVisitorActive: readNumber(
      env.CREATE_GAME_ACTIVE_CAP_PER_VISITOR,
      DEFAULT_CREATE_GAME_ACTIVE_CAP_PER_VISITOR,
      {
        min: 1,
        max: 1_000_000,
      },
    ),
    globalActive: readNumber(
      env.CREATE_GAME_ACTIVE_CAP_GLOBAL,
      DEFAULT_CREATE_GAME_ACTIVE_CAP_GLOBAL,
      {
        min: 1,
        max: 1_000_000,
      },
    ),
    activeTtlMs: ttlHours * 60 * 60 * 1000,
  };
}

/**
 * Drops the active games whose TTL has passed.
 *
 * An abandoned game holds its slot until its TTL expires (24 hours by
 * default). The sweep is what returns the slot, so it runs on every
 * admission decision as well as on the Durable Object's alarm.
 */
export function sweepExpiredActiveGames(
  state: CreateGameLimiterState,
  now: number,
): CreateGameLimiterState {
  let changed = false;
  const activeGames: Record<string, CreateGameActiveGame> = {};
  for (const [gameId, game] of Object.entries(state.activeGames)) {
    if (game.expiresAt > now) {
      activeGames[gameId] = game;
    } else {
      changed = true;
    }
  }
  if (!changed) return state;
  return { ...state, activeGames };
}

/**
 * Drops the visitors whose rate window has passed.
 *
 * A visitor's window is reset when it expires, so an expired entry carries
 * no information - dropping it changes nothing about the decision. It
 * matters because a cookieless request is charged to a *fresh* id, so the
 * map of visitors would otherwise grow for ever.
 */
export function sweepExpiredVisitors(
  state: CreateGameLimiterState,
  now: number,
  windowMs: number,
): CreateGameLimiterState {
  let changed = false;
  const visitors: Record<string, CreateGameLimiterVisitor> = {};
  for (const [visitorId, visitor] of Object.entries(state.visitors)) {
    if (now - visitor.windowStartedAt < windowMs) {
      visitors[visitorId] = visitor;
    } else {
      changed = true;
    }
  }
  if (!changed) return state;
  return { ...state, visitors };
}

export interface CreateGameAdmissionOutcome {
  readonly allowed: boolean;
  readonly reason?: string;
  readonly nextState: CreateGameLimiterState;
}

/**
 * Decides whether one game creation is admitted.
 *
 * The four bounds are checked in a fixed order, and each one is checked
 * against the visitor that the request actually is:
 *
 *  - `per-visitor-rate`    - this visitor's own requests in this window.
 *  - `global-rate`         - every request in the deployment in this window.
 *  - `per-visitor-active`  - this visitor's own unfinished games.
 *  - `global-active`       - every unfinished game in the deployment.
 *
 * The two global bounds are the ones a client cannot escape by dropping its
 * cookie, and they are never relaxed.
 */
export function decideCreateGameAdmission(
  state: CreateGameLimiterState,
  visitorId: string,
  gameId: string,
  limits: CreateGameLimiterLimits,
  now: number = Date.now(),
): CreateGameAdmissionOutcome {
  const swept = sweepExpiredVisitors(sweepExpiredActiveGames(state, now), now, limits.windowMs);

  let globalWindowStartedAt = swept.windowStartedAt;
  let globalRequests = swept.globalRequests;
  if (now - globalWindowStartedAt >= limits.windowMs) {
    globalWindowStartedAt = now;
    globalRequests = 0;
  }

  const visitors: Record<string, CreateGameLimiterVisitor> = { ...swept.visitors };
  let visitor = visitors[visitorId];
  if (visitor === undefined || now - visitor.windowStartedAt >= limits.windowMs) {
    visitor = { windowStartedAt: now, requests: 0 };
  }

  const activeGames: Record<string, CreateGameActiveGame> = { ...swept.activeGames };
  const visitorActive = Object.values(activeGames).filter((g) => g.visitorId === visitorId).length;
  const globalActive = Object.keys(activeGames).length;

  if (visitor.requests >= limits.perVisitorRequests) {
    return { allowed: false, reason: 'per-visitor-rate', nextState: swept };
  }
  if (globalRequests >= limits.globalRequests) {
    return { allowed: false, reason: 'global-rate', nextState: swept };
  }
  if (visitorActive >= limits.perVisitorActive) {
    return { allowed: false, reason: 'per-visitor-active-cap', nextState: swept };
  }
  if (globalActive >= limits.globalActive) {
    return { allowed: false, reason: 'global-active-cap', nextState: swept };
  }

  visitors[visitorId] = {
    windowStartedAt: visitor.windowStartedAt,
    requests: visitor.requests + 1,
  };
  activeGames[gameId] = { visitorId, expiresAt: now + limits.activeTtlMs };

  const nextState: CreateGameLimiterState = {
    windowStartedAt: globalWindowStartedAt,
    globalRequests: globalRequests + 1,
    visitors,
    activeGames,
  };
  return { allowed: true, nextState };
}

import type { DurableObjectState } from '@cloudflare/workers-types';

export class CreateGameLimiter {
  readonly #ctx: DurableObjectState;
  readonly #env: WorkerEnv;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.#ctx = ctx;
    this.#env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/admit') return this.#admit(request);
    if (url.pathname === '/release') return this.#release(request);
    return json({ allowed: false, reason: 'unknown-route' }, 404);
  }

  /**
   * The TTL sweep, on the Durable Object's alarm.
   *
   * An abandoned game holds its active slot for the whole TTL (24 hours by
   * default). The admission decision sweeps expired games as well, so an
   * expired slot never blocks a new game - but without this alarm a
   * deployment that went quiet would keep every abandoned game in storage
   * for ever, because no admission would ever arrive to sweep it.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    const limits = readCreateGameLimiterLimits(this.#env);
    const state = await this.#ctx.storage.transaction(async (txn) => {
      const current = await txn.get<CreateGameLimiterState>(CREATE_GAME_LIMITER_STATE_KEY);
      if (current === undefined) return undefined;
      const swept = sweepExpiredVisitors(
        sweepExpiredActiveGames(current, now),
        now,
        limits.windowMs,
      );
      if (swept !== current) {
        await txn.put(CREATE_GAME_LIMITER_STATE_KEY, swept);
      }
      return swept;
    });
    if (state === undefined) return;
    await this.#scheduleSweep(state);
  }

  async #admit(request: Request): Promise<Response> {
    if (request.method !== 'POST')
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    const body = await readJson(request);
    if (body === undefined) return json({ allowed: false, reason: 'malformed-request' }, 400);
    if (typeof body.visitorId !== 'string' || body.visitorId === '') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }
    if (typeof body.gameId !== 'string' || body.gameId === '') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const now = Date.now();
    const limits = readCreateGameLimiterLimits(this.#env);

    const outcome = await this.#ctx.storage.transaction(async (txn) => {
      const current =
        (await txn.get<CreateGameLimiterState>(CREATE_GAME_LIMITER_STATE_KEY)) ??
        initialCreateGameLimiterState(now);
      const decision = decideCreateGameAdmission(
        current,
        body.visitorId as string,
        body.gameId as string,
        limits,
        now,
      );
      if (decision.nextState !== current) {
        await txn.put(CREATE_GAME_LIMITER_STATE_KEY, decision.nextState);
      }
      return decision;
    });

    // The sweep is scheduled after the decision, never inside it: a failure
    // to schedule an alarm must not fail an admission.
    await this.#scheduleSweep(outcome.nextState);

    return json({
      allowed: outcome.allowed,
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
    });
  }

  async #release(request: Request): Promise<Response> {
    if (request.method !== 'POST')
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    const body = await readJson(request);
    if (body === undefined) return json({ allowed: false, reason: 'malformed-request' }, 400);
    if (typeof body.gameId !== 'string' || body.gameId === '') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const outcome = await this.#ctx.storage.transaction(async (txn) => {
      const current = await txn.get<CreateGameLimiterState>(CREATE_GAME_LIMITER_STATE_KEY);
      if (current === undefined)
        return { released: false, nextState: undefined as CreateGameLimiterState | undefined };
      if (current.activeGames[body.gameId as string] === undefined) {
        return { released: false, nextState: current };
      }
      const activeGames = { ...current.activeGames };
      delete activeGames[body.gameId as string];
      const nextState: CreateGameLimiterState = { ...current, activeGames };
      await txn.put(CREATE_GAME_LIMITER_STATE_KEY, nextState);
      return { released: true, nextState };
    });

    if (outcome.nextState !== undefined) {
      await this.#scheduleSweep(outcome.nextState);
    }

    return json({ released: outcome.released });
  }

  /**
   * Schedules the TTL sweep for the earliest expiry in the state.
   *
   * Best effort on purpose: the admission decision sweeps expired games
   * anyway, so an alarm that cannot be scheduled costs storage, not
   * correctness. It must never turn into a failed admission, because the
   * limiter is fail-open and an admission that fails open is an admission
   * that was allowed.
   */
  async #scheduleSweep(state: CreateGameLimiterState): Promise<void> {
    try {
      let earliest: number | undefined;
      for (const game of Object.values(state.activeGames)) {
        if (earliest === undefined || game.expiresAt < earliest) {
          earliest = game.expiresAt;
        }
      }
      if (earliest === undefined) {
        await this.#ctx.storage.deleteAlarm();
        return;
      }
      const pending = await this.#ctx.storage.getAlarm();
      if (pending !== null && pending <= earliest) return;
      await this.#ctx.storage.setAlarm(Math.max(earliest, Date.now() + 1000));
    } catch {
      // The sweep is an optimisation; the admission decision always sweeps.
    }
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return parsed as Record<string, unknown>;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export interface CreateGameAdmissionResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

/**
 * Asks the limiter whether one game creation may proceed.
 *
 * **Fail-open.** If the platform binding is absent, if the Durable Object
 * cannot be reached, or if it answers with something unusable, the request
 * is allowed: an infrastructure failure must not take the product down.
 *
 * The platform rate-limit binding is consulted first, as defence in depth.
 * It is keyed on the visitor id, which for a cookieless request is minted
 * for that one request - so the platform counter is a per-visitor backstop,
 * not the aggregate bound. The aggregate bound is the Durable Object's
 * global rate cap and global active cap, which no client can escape.
 */
export async function admitCreateGame(
  env: WorkerEnv,
  request: { readonly visitorId: string; readonly gameId: string },
): Promise<CreateGameAdmissionResult> {
  const platform = env.CREATE_GAME_RATE_LIMIT;
  if (platform !== undefined) {
    try {
      const outcome = await platform.limit({ key: request.visitorId });
      if (outcome.success !== true) {
        return { allowed: false, reason: 'platform-rate-limit' };
      }
    } catch {
      // Fail open.
    }
  }

  const namespace = env.CREATE_GAME_LIMITER;
  if (namespace === undefined) {
    return { allowed: true };
  }
  try {
    const stub = namespace.get(namespace.idFromName(CREATE_GAME_LIMITER_OBJECT_NAME));
    const response = await stub.fetch(`${CREATE_GAME_LIMITER_ORIGIN}/admit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ visitorId: request.visitorId, gameId: request.gameId }),
    });
    if (!response.ok) {
      return { allowed: true };
    }
    const payload = await response.json();
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return { allowed: true };
    }
    const record = payload as Record<string, unknown>;
    if (typeof record.allowed !== 'boolean') {
      return { allowed: true };
    }
    return {
      allowed: record.allowed,
      ...(typeof record.reason === 'string' ? { reason: record.reason } : {}),
    };
  } catch {
    return { allowed: true };
  }
}

export async function releaseCreateGame(env: WorkerEnv, gameId: string): Promise<void> {
  const namespace = env.CREATE_GAME_LIMITER;
  if (namespace === undefined) return;
  try {
    const stub = namespace.get(namespace.idFromName(CREATE_GAME_LIMITER_OBJECT_NAME));
    await stub.fetch(`${CREATE_GAME_LIMITER_ORIGIN}/release`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameId }),
    });
  } catch {
    // Best effort.
  }
}
