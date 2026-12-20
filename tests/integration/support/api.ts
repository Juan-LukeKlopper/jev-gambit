/**
 * A client for the Worker's JSON API.
 *
 * Every request goes through the real Worker: the runtime hands it to the
 * Worker's own default export, so the Durable Object, the session signing,
 * the body-size limit, the strict schemas and the error mapping are all the
 * production ones. Nothing about the request path is stubbed.
 *
 * This module is shared by the integration suite and the security suite;
 * both run against the same contract.
 */

import { SELF } from 'cloudflare:test';
import { expect } from 'vitest';

import {
  branchResponseSchema,
  createGameResponseSchema,
  errorResponseSchema,
  gameStateResponseSchema,
  moveResponseSchema,
  providersResponseSchema,
} from '@jevs-gambit/contracts';
import type {
  BranchRequest,
  BranchResponse,
  Color,
  CreateGameResponse,
  ErrorCode,
  ErrorResponse,
  GameStateResponse,
  JevStyle,
  MoveRequest,
  MoveResponse,
  ProviderId,
  ProvidersResponse,
  SubmittedMove,
} from '@jevs-gambit/contracts';

/** The origin the API is reached on. */
export const TEST_ORIGIN = 'https://jevs-gambit.test';

/** A response from the Worker, with its body already read. */
export interface ApiResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  /** The parsed body, or `undefined` when the body was empty or not JSON. */
  readonly body: unknown;
}

/**
 * The three values that identify a game, its branch and the browser session.
 *
 * The token is **mutable on purpose**. The server rotates the session token on
 * every state change, so a token that was superseded stops working
 * immediately. A client therefore has to adopt the newest token from every
 * response; this object is the client's view of its own session, and the
 * helpers below keep it up to date the way a real client would.
 *
 * Use {@link snapshotSession} to capture a token that the server has already
 * superseded, for the tests that assert such a token is refused.
 */
export interface GameSession {
  readonly gameId: string;
  branchId: string;
  sessionToken: string;
}

/** A frozen copy of a session, captured at a point in time. */
export function snapshotSession(session: GameSession): GameSession {
  return {
    gameId: session.gameId,
    branchId: session.branchId,
    sessionToken: session.sessionToken,
  };
}

/** Parse a body as JSON, tolerating an empty or malformed one. */
function parseJson(text: string): unknown {
  if (text.trim() === '') {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Send a request to the Worker and read the whole response. */
export async function callApi(path: string, init: RequestInit = {}): Promise<ApiResponse> {
  const response = await SELF.fetch(`${TEST_ORIGIN}${path}`, init);
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, body: parseJson(text) };
}

/** Build the init for a JSON request. */
export function jsonRequest(
  method: 'GET' | 'POST',
  body: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): RequestInit {
  return {
    method,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

/** Assert an HTTP status, with the body in the failure message. */
export function expectStatus(response: ApiResponse, status: number): void {
  expect(
    response.status,
    `expected HTTP ${status}, got ${response.status}; body: ${response.text}`,
  ).toBe(status);
}

/** Assert that a response is the structured error the contract describes. */
export function expectErrorBody(
  response: ApiResponse,
  code: ErrorCode,
  status: number,
): ErrorResponse {
  expectStatus(response, status);
  const parsed = errorResponseSchema.safeParse(response.body);
  if (!parsed.success) {
    throw new Error(`expected an error body with code "${code}", got: ${response.text}`);
  }
  expect(parsed.data.error.code).toBe(code);
  return parsed.data;
}

/** Assert that a response is a structured error with one of several codes. */
export function expectErrorBodyWith(
  response: ApiResponse,
  codes: readonly ErrorCode[],
  statuses: readonly number[],
): ErrorResponse {
  const parsed = errorResponseSchema.safeParse(response.body);
  if (!parsed.success) {
    throw new Error(
      `expected a structured error body with one of [${codes.join(', ')}], got HTTP ` +
        `${response.status}: ${response.text}`,
    );
  }
  expect(codes, `unexpected error code "${parsed.data.error.code}": ${response.text}`).toContain(
    parsed.data.error.code,
  );
  expect(
    statuses,
    `unexpected status ${response.status} for code "${parsed.data.error.code}"`,
  ).toContain(response.status);
  return parsed.data;
}

/** A fresh idempotency key. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** The session described by a `createGame` response. */
export function sessionOf(created: CreateGameResponse): GameSession {
  return {
    gameId: created.gameId,
    branchId: created.branchId,
    sessionToken: created.sessionToken,
  };
}

/** Create a game and return the validated response. */
export async function createGame(
  options: {
    readonly provider?: ProviderId;
    readonly humanColor?: Color;
    readonly style?: JevStyle;
  } = {},
): Promise<CreateGameResponse> {
  // Each created game uses a fresh visitor id so that the per-visitor active
  // game cap does not accumulate across the integration suite's many games.
  const visitorId = crypto.randomUUID();
  const response = await callApi(
    '/api/game',
    jsonRequest(
      'POST',
      {
        provider: options.provider ?? 'mock',
        humanColor: options.humanColor ?? 'white',
        ...(options.style === undefined ? {} : { style: options.style }),
      },
      { Cookie: `__jg_visitor=${visitorId}` },
    ),
  );
  expectStatus(response, 200);
  return createGameResponseSchema.parse(response.body);
}

/** Read the provider list. */
export async function readProviders(): Promise<ProvidersResponse> {
  const response = await callApi('/api/providers');
  expectStatus(response, 200);
  return providersResponseSchema.parse(response.body);
}

/**
 * Adopt the token and branch the server just handed back.
 *
 * A successful move or branch rotates the session token. A client that keeps
 * using the old one would be refused, exactly as a real client would be.
 *
 * The branch response is the move response - the contract defines
 * `branchResponseSchema` as `moveResponseSchema` - so one schema serves both.
 */
function refreshSession(session: GameSession, response: ApiResponse): void {
  if (response.status !== 200) {
    return;
  }
  const parsed = moveResponseSchema.safeParse(response.body);
  if (!parsed.success) {
    return;
  }
  session.sessionToken = parsed.data.sessionToken;
  session.branchId = parsed.data.branchId;
}

/** Send a move request and return the raw response. */
export async function submitMove(
  session: GameSession,
  move: SubmittedMove,
  idempotencyKey: string = newIdempotencyKey(),
): Promise<ApiResponse> {
  const request: MoveRequest = {
    gameId: session.gameId,
    branchId: session.branchId,
    sessionToken: session.sessionToken,
    move,
    idempotencyKey,
  };
  const response = await callApi('/api/move', jsonRequest('POST', request));
  refreshSession(session, response);
  return response;
}

/** Send a move request and return the validated response. */
export async function submitMoveOk(
  session: GameSession,
  move: SubmittedMove,
  idempotencyKey: string = newIdempotencyKey(),
): Promise<MoveResponse> {
  const response = await submitMove(session, move, idempotencyKey);
  expectStatus(response, 200);
  return moveResponseSchema.parse(response.body);
}

/**
 * Send a branch request and return the raw response.
 *
 * The body is the one the contract describes: the game, the branch to branch
 * from, the session token, the alternative to play instead of the move the
 * model chose, and an idempotency key.
 *
 * A successful branch is a state change, so the server rotates the session
 * token and moves the session onto the new branch. The helper adopts both,
 * exactly as `submitMove` does, so a client that keeps using the helper
 * stays current.
 */
export async function submitBranch(
  session: GameSession,
  moveId: string,
  idempotencyKey: string = newIdempotencyKey(),
): Promise<ApiResponse> {
  const request: BranchRequest = {
    gameId: session.gameId,
    branchId: session.branchId,
    sessionToken: session.sessionToken,
    moveId,
    idempotencyKey,
  };
  const response = await callApi('/api/branch', jsonRequest('POST', request));
  refreshSession(session, response);
  return response;
}

/** Send a branch request and return the validated response. */
export async function submitBranchOk(
  session: GameSession,
  moveId: string,
  idempotencyKey: string = newIdempotencyKey(),
): Promise<BranchResponse> {
  const response = await submitBranch(session, moveId, idempotencyKey);
  expectStatus(response, 200);
  return branchResponseSchema.parse(response.body);
}

/** Read the authoritative state of a game, and return the raw response. */
export async function readGameState(session: GameSession): Promise<ApiResponse> {
  // ADR-012: the session token authenticates via the `Authorization` header.
  // `gameId` and `branchId` are the only query parameters - they identify,
  // they do not authenticate - so the URL the helper builds never contains a
  // live credential.
  const params = new URLSearchParams({
    gameId: session.gameId,
    branchId: session.branchId,
  });
  return callApi(`/api/game?${params.toString()}`, {
    headers: { authorization: `Bearer ${session.sessionToken}` },
  });
}

/** Read the authoritative state of a game, and validate it. */
export async function readGameStateOk(session: GameSession): Promise<GameStateResponse> {
  const response = await readGameState(session);
  expectStatus(response, 200);
  return gameStateResponseSchema.parse(response.body);
}
