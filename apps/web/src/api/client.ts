/**
 * The typed client for the Jev's Gambit API.
 *
 * Every response is validated against the contract schemas before it is
 * used. A response that does not match the contract is an error, not
 * something to guess at: the browser would rather tell the player that the
 * server sent something unreadable than render a position it invented.
 *
 * The client never logs. Session tokens and visitor credentials pass
 * through it untouched and are never written anywhere — and, per ADR-012,
 * the session token for a game-state read travels only in the
 * `Authorization` header, so no URL this client ever builds contains a live
 * credential.
 */

import type {
  BranchRequest,
  BranchResponse,
  Color,
  CreateGameResponse,
  ErrorCode,
  GameStateResponse,
  JevStyle,
  MoveRequest,
  MoveResponse,
  ProviderId,
  ProvidersResponse,
  VisitorCredential,
} from '@jevs-gambit/contracts';
import {
  branchResponseSchema,
  createGameResponseSchema,
  errorResponseSchema,
  gameStateResponseSchema,
  moveResponseSchema,
  providersResponseSchema,
} from '@jevs-gambit/contracts';

import { ApiError } from './errors.js';

/**
 * The body of a `createGame` request.
 *
 * The contract schema defaults `humanColor` to `white`, so the field is
 * optional here even though the parsed request always carries it.
 */
export interface CreateGameInput {
  readonly provider: ProviderId;
  readonly humanColor?: Color;
  /** How Jev should play; the server defaults to `balanced`. */
  readonly style?: JevStyle;
  readonly credential?: VisitorCredential;
}

/**
 * The shape of a contract schema, expressed structurally.
 *
 * `zod` is not a dependency of the browser bundle — it belongs to the
 * contract layer — so the client describes what it needs from a schema
 * rather than importing one.
 */
export interface ResponseSchema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: unknown };
}

/** How the client is configured. */
export interface ApiClientOptions {
  /**
   * The base URL of the API. Empty (the default) means same-origin, which
   * is the only correct value in production.
   */
  readonly baseUrl?: string;
  /** The `fetch` implementation to use. Defaults to the browser's. */
  readonly fetchImpl?: typeof fetch;
  /** How long to wait for a response, in milliseconds. */
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * The guidance the browser adds for the error codes it knows about.
 *
 * The server's own message says *what happened*; these say *what the player
 * can do about it*, which the server cannot know — only the browser knows
 * what the board looks like. The two are shown together, so nothing the
 * server said is thrown away.
 *
 * `turn-ambiguous` is the sharpest case. The server refused the turn on
 * purpose: the model may or may not have answered, the call may already
 * have been billed, and the server therefore did **not** retry it. The
 * message must not promise an automatic retry — the player is told to look
 * at the board first, because a blind resend could be a second billable
 * call.
 */
const CODE_GUIDANCE: Readonly<Partial<Record<ErrorCode, string>>> = {
  'turn-ambiguous':
    'This turn could not be resolved safely. Refresh the game to see whether the model replied; if the board has not changed, this branch cannot continue and you will need to start a new game.',
  'game-length-limit': 'This line cannot grow any further: no more moves can be added to it.',
  'branch-limit': 'This game cannot grow any further: no more branches can be added to it.',
  'provider-not-configured':
    'This deployment cannot serve that provider right now. Play the free demo instead, or bring your own key for a provider that accepts one.',
  'provider-error':
    'The provider refused the request. If you brought your own key, check that it is correct and still active; otherwise try again in a moment.',
  'provider-timeout':
    'The provider did not answer in time. Try again — the same request is reused, so a move that did reach the model is never asked for twice.',
  'provider-unavailable':
    'The provider is unavailable right now. Try again in a moment, or play the free demo.',
  'rate-limited':
    'This deployment has used up its allowance for model calls, or it is busy at the moment. Try again later.',
  forbidden:
    'The request was refused. If you brought your own key, check that it is correct and still active; otherwise try again or play the free demo.',
  unauthorized:
    'Your session is no longer valid: the token has expired, or the game was closed. Start a new game to carry on.',
};

/**
 * The error codes a plain repeat of the same request could plausibly fix.
 *
 * `turn-ambiguous` is deliberately absent: the turn is not retried, by the
 * server or by the browser, because the first attempt may already have been
 * billed.
 */
const RETRYABLE_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'rate-limited',
  'provider-timeout',
  'provider-unavailable',
]);

/**
 * The message shown for a structured server error.
 *
 * The server's message is always kept. When the browser knows the code, the
 * player's guidance is put in front of it rather than in place of it.
 */
function describeErrorCode(code: ErrorCode, serverMessage: string): string {
  const guidance = CODE_GUIDANCE[code];
  if (guidance === undefined) {
    return serverMessage;
  }
  // A refused origin is a transport-level refusal, not a model-key problem;
  // the server's own sentence is the whole story.
  if (code === 'forbidden' && /origin/i.test(serverMessage)) {
    return serverMessage;
  }
  return `${guidance} (${serverMessage})`;
}

/** Strip a trailing slash so paths can be appended without doubling it. */
export function normaliseBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed === '' || trimmed === '/') {
    return '';
  }
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

/**
 * A fresh idempotency key.
 *
 * `crypto.randomUUID` needs a secure context; the fallback keeps the client
 * working when the page is served over plain HTTP on a LAN.
 */
export function newIdempotencyKey(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  webCrypto.getRandomValues(bytes);
  let key = '';
  for (const byte of bytes) {
    key += byte.toString(16).padStart(2, '0');
  }
  return key;
}

/** The browser's client for the Jev's Gambit API. */
export class ApiClient {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: ApiClientOptions = {}) {
    this.#baseUrl = normaliseBaseUrl(options.baseUrl ?? '');
    this.#fetch = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** The base URL this client talks to. */
  get baseUrl(): string {
    return this.#baseUrl;
  }

  /** Start a new game. */
  createGame(request: CreateGameInput): Promise<CreateGameResponse> {
    return this.#request('/api/game', 'POST', request, createGameResponseSchema);
  }

  /** Play a move and receive the model's reply. */
  submitMove(request: MoveRequest): Promise<MoveResponse> {
    return this.#request('/api/move', 'POST', request, moveResponseSchema);
  }

  /**
   * Fork a branch from an alternative the model considered.
   *
   * The alternatives are already on disk, so this costs **no** provider
   * call: it replays the line the player chose instead and hands back the
   * new branch's state and its own token.
   */
  branch(request: BranchRequest): Promise<BranchResponse> {
    return this.#request('/api/branch', 'POST', request, branchResponseSchema);
  }

  /**
   * Resign the game.
   *
   * A resignation is a state change, so the session token rotates in the
   * answer, exactly as a move does. The answer is the ordinary game-state
   * shape, with `status.termination` naming the resignation.
   */
  resign(request: {
    readonly gameId: string;
    readonly branchId: string;
    readonly sessionToken: string;
  }): Promise<GameStateResponse> {
    return this.#request('/api/resign', 'POST', request, gameStateResponseSchema);
  }

  /**
   * Read the authoritative state of a game.
   *
   * The session token travels in the `Authorization: Bearer` header
   * (ADR-012), never in the URL: a URL — including its query string — is
   * copied by browser history, proxied access logs and analytics, none of
   * which the browser controls. `gameId` and `branchId` remain query
   * parameters because they identify the resource; they do not authenticate.
   */
  gameState(query: {
    readonly gameId: string;
    readonly branchId: string;
    readonly sessionToken: string;
  }): Promise<GameStateResponse> {
    const params = new URLSearchParams({
      gameId: query.gameId,
      branchId: query.branchId,
    });
    return this.#request(
      `/api/game?${params.toString()}`,
      'GET',
      undefined,
      gameStateResponseSchema,
      { authorization: `Bearer ${query.sessionToken}` },
    );
  }

  /** List the decision providers this deployment offers. */
  providers(): Promise<ProvidersResponse> {
    return this.#request('/api/providers', 'GET', undefined, providersResponseSchema);
  }

  async #request<T>(
    path: string,
    method: 'GET' | 'POST',
    body: unknown,
    schema: ResponseSchema<T>,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<T> {
    const url = `${this.#baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.#timeoutMs);

    let response: Response;
    try {
      response = await this.#fetch(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
          ...extraHeaders,
        },
        body: method === 'POST' ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (cause) {
      if (isAbortError(cause)) {
        throw new ApiError('timeout', 'The server did not answer in time.', {
          retryable: true,
          cause,
        });
      }
      throw new ApiError('network', 'The server could not be reached.', {
        retryable: true,
        cause,
      });
    } finally {
      clearTimeout(timer);
    }

    const text = await this.#readBody(response);
    const payload = this.#parseJson(text);

    if (!response.ok) {
      throw this.#toHttpError(response, payload);
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError(
        'invalid-response',
        'The server sent a response this client could not read.',
        { status: response.status, retryable: false },
      );
    }
    return parsed.data;
  }

  async #readBody(response: Response): Promise<string> {
    try {
      return await response.text();
    } catch (cause) {
      throw new ApiError('network', 'The connection dropped while reading the response.', {
        retryable: true,
        cause,
      });
    }
  }

  #parseJson(text: string): unknown {
    if (text.trim() === '') {
      return undefined;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  #toHttpError(response: Response, payload: unknown): ApiError {
    const parsed = errorResponseSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, requestId } = parsed.data.error;
      return new ApiError('http', describeErrorCode(code, message), {
        code,
        status: response.status,
        requestId,
        retryable: RETRYABLE_CODES.has(code),
      });
    }
    return new ApiError('http', `The server returned status ${response.status}.`, {
      status: response.status,
      retryable: response.status >= 500,
    });
  }
}

function isAbortError(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    (value as { name?: unknown }).name === 'AbortError'
  );
}
