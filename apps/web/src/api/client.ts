/**
 * The typed client for the Jev's Gambit API.
 *
 * Every response is validated against the contract schemas before it is
 * used. A response that does not match the contract is an error, not
 * something to guess at: the browser would rather tell the player that the
 * server sent something unreadable than render a position it invented.
 *
 * The client never logs. Session tokens and visitor credentials pass
 * through it untouched and are never written anywhere.
 */

import type {
  Color,
  CreateGameResponse,
  GameStateResponse,
  MoveRequest,
  MoveResponse,
  ProviderId,
  ProvidersResponse,
  VisitorCredential,
} from '@jevs-gambit/contracts';
import {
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

  /** Read the authoritative state of a game. */
  gameState(query: {
    readonly gameId: string;
    readonly branchId: string;
    readonly sessionToken: string;
  }): Promise<GameStateResponse> {
    const params = new URLSearchParams({
      gameId: query.gameId,
      branchId: query.branchId,
      sessionToken: query.sessionToken,
    });
    return this.#request(
      `/api/game?${params.toString()}`,
      'GET',
      undefined,
      gameStateResponseSchema,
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
      return new ApiError('http', message, {
        code,
        status: response.status,
        requestId,
        retryable: code === 'rate-limited' || code === 'provider-timeout',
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
