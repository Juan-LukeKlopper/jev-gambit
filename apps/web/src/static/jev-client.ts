/**
 * The browser's TypeSafe Jev client for the static BYOK build.
 *
 * The browser generates the legal move set with chess-core, sends the same
 * structured state/criteria choice question the Worker sends, then verifies
 * the returned identifier is one of the candidates offered. It never asks the
 * model to write chess notation or to invent a move.
 *
 * The request goes to the same-origin `/api/jev` relay because TypeSafe's API
 * rejects browser-origin CORS preflights. The relay holds no key and does not
 * log; the visitor's key is only in this request's Authorization header.
 */

import type { DecisionState, JevStyle, LegalMove } from '@jevs-gambit/contracts';

import { ApiError } from '../api/errors.js';
import type { ProviderDecision } from './decision.js';
import { buildInstructions, buildJevCriteria, buildStatePayload } from './prompt.js';

/** Where the same-origin relay forwards TypeSafe requests. */
export const JEV_RELAY_PATH = '/api/jev';

/** The TypeSafe model aliases offered by the static build. */
export const JEV_MODELS = ['jev-latest', 'jev-preview'] as const;

/** The TypeSafe model alias requested by default. */
export const JEV_DEFAULT_MODEL: (typeof JEV_MODELS)[number] = 'jev-latest';

/** Hard outbound request timeout in milliseconds. */
export const JEV_TIMEOUT_MS = 30_000;

/** The largest response body the browser accepts. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

/** The documented maximum number of choice options. */
const MAX_OPTIONS = 255;

/** A validated TypeSafe System One choice answer. */
export interface ParsedChoice {
  readonly choice: string;
  readonly confidence?: number;
  readonly probabilities?: Record<string, number>;
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** Options for one Jev decision. */
export interface JevDecisionOptions {
  readonly state: DecisionState;
  readonly legalMoves: readonly LegalMove[];
  readonly style: JevStyle;
  readonly apiKey: string;
  readonly model?: string;
  readonly fetchImpl?: typeof fetch;
  readonly endpoint?: string;
  readonly timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function malformed(detail: string): ApiError {
  return new ApiError(
    'http',
    `Jev returned an answer that could not be used (${detail}). No move was played.`,
    { code: 'provider-error', status: 502 },
  );
}

function statusFailure(status: number): ApiError {
  if (status === 401 || status === 403) {
    return new ApiError(
      'http',
      'The Jev API refused the key. Check that it is correct and still active, or play the free demo.',
      { code: 'forbidden', status: 403 },
    );
  }
  if (status === 429) {
    return new ApiError('http', 'Jev rate-limited this key. Wait a moment and try again.', {
      code: 'rate-limited',
      status: 429,
      retryable: true,
    });
  }
  if (status === 404 || status === 405) {
    return new ApiError(
      'http',
      'The Jev relay is not available on this deployment. The free demo still works.',
      { code: 'provider-not-configured', status: 503 },
    );
  }
  if (status >= 500) {
    return new ApiError('http', 'Jev is unavailable right now. Try again in a moment.', {
      code: 'provider-unavailable',
      status: 502,
      retryable: true,
    });
  }
  return new ApiError('http', `Jev rejected the request (HTTP ${status}). No move was played.`, {
    code: 'provider-error',
    status: 502,
  });
}

/**
 * Parses and validates a TypeSafe System One response body.
 *
 * Only the documented fields are read; anything that does not match the
 * shape is refused rather than guessed.
 */
export function parseSystemOneResponse(body: unknown): ParsedChoice {
  if (!isRecord(body)) {
    throw malformed('not an object');
  }

  let model: string | undefined;
  if (body.model !== undefined) {
    if (typeof body.model !== 'string' || body.model.length === 0 || body.model.length > 128) {
      throw malformed('invalid model');
    }
    model = body.model;
  }

  const answers = body.answers;
  if (!isRecord(answers)) {
    throw malformed('missing answers');
  }
  const rawAnswer = answers.move;
  if (!isRecord(rawAnswer)) {
    throw malformed('missing move answer');
  }
  if (rawAnswer.type !== 'choice') {
    throw malformed('unexpected answer type');
  }
  const choice = rawAnswer.choice;
  if (typeof choice !== 'string' || choice.length === 0) {
    throw malformed('missing choice');
  }

  let confidence: number | undefined;
  if (rawAnswer.confidence !== undefined) {
    if (
      typeof rawAnswer.confidence !== 'number' ||
      !Number.isFinite(rawAnswer.confidence) ||
      rawAnswer.confidence < 0 ||
      rawAnswer.confidence > 1
    ) {
      throw malformed('invalid confidence');
    }
    confidence = rawAnswer.confidence;
  }

  let probabilities: Record<string, number> | undefined;
  if (rawAnswer.probabilities !== undefined) {
    if (!isRecord(rawAnswer.probabilities)) {
      throw malformed('invalid probabilities');
    }
    const parsed: Record<string, number> = {};
    for (const [id, value] of Object.entries(rawAnswer.probabilities)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        throw malformed('invalid probability');
      }
      parsed[id] = value;
    }
    probabilities = parsed;
  }

  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  if (body.usage !== undefined) {
    if (!isRecord(body.usage)) {
      throw malformed('invalid usage');
    }
    const readTokens = (value: unknown): number | undefined => {
      if (value === undefined) {
        return undefined;
      }
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw malformed('invalid token usage');
      }
      return value;
    };
    inputTokens = readTokens(body.usage.input_tokens);
    outputTokens = readTokens(body.usage.output_tokens);
  }

  return {
    choice,
    ...(confidence === undefined ? {} : { confidence }),
    ...(probabilities === undefined ? {} : { probabilities }),
    ...(model === undefined ? {} : { model }),
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

/** Restricts a provider distribution to the candidates that were offered. */
export function filterProbabilities(
  probabilities: Record<string, number> | undefined,
  candidateIds: ReadonlySet<string>,
): Record<string, number> | undefined {
  if (probabilities === undefined) {
    return undefined;
  }
  const filtered: Record<string, number> = {};
  for (const [id, probability] of Object.entries(probabilities)) {
    if (candidateIds.has(id)) {
      filtered[id] = probability;
    }
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

/** Builds the exact request body sent to TypeSafe via the relay. */
export function buildJevRequest(
  state: DecisionState,
  legalMoves: readonly LegalMove[],
  style: JevStyle,
  model: string = JEV_DEFAULT_MODEL,
): Record<string, unknown> {
  const criteria = buildJevCriteria(state, legalMoves);
  const optionCount = Object.keys(criteria).length;
  if (optionCount < 1 || optionCount > MAX_OPTIONS) {
    throw new ApiError(
      'http',
      'The position could not be offered to Jev as a set of legal moves.',
      {
        code: 'internal-error',
        status: 500,
      },
    );
  }
  return {
    model,
    state: buildStatePayload(state),
    questions: {
      move: {
        type: 'choice',
        instructions: buildInstructions(state, style),
        criteria,
      },
    },
  };
}

function transportFailure(cause: unknown, stage: 'connect' | 'body', timedOut: boolean): ApiError {
  if (timedOut || isAbortError(cause)) {
    return new ApiError('timeout', 'Jev did not answer in time. Try again.', {
      code: 'provider-timeout',
      retryable: true,
      cause,
    });
  }
  if (stage === 'body') {
    return new ApiError('network', "The connection dropped while reading Jev's answer.", {
      code: 'provider-unavailable',
      retryable: true,
      cause,
    });
  }
  return new ApiError(
    'network',
    'The Jev relay could not be reached. Check your connection and try again.',
    { code: 'provider-unavailable', retryable: true, cause },
  );
}

/** Calls the keyless relay and returns the validated Jev decision. */
export async function decideWithJev(options: JevDecisionOptions): Promise<ProviderDecision> {
  const apiKey = options.apiKey.trim();
  if (apiKey === '') {
    throw new ApiError('http', 'Enter your Jev key before asking Jev to move.', {
      code: 'provider-not-configured',
      status: 503,
    });
  }

  const model = options.model ?? JEV_DEFAULT_MODEL;
  const body = buildJevRequest(options.state, options.legalMoves, options.style, model);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? JEV_TIMEOUT_MS;
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const startedAt = Date.now();

  try {
    let response: Response;
    try {
      response = await fetchImpl(options.endpoint ?? JEV_RELAY_PATH, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (cause: unknown) {
      throw transportFailure(cause, 'connect', controller.signal.aborted);
    }

    if (!response.ok) {
      throw statusFailure(response.status);
    }

    const declaredLength = response.headers.get('content-length');
    if (declaredLength !== null) {
      const bytes = Number(declaredLength);
      if (Number.isFinite(bytes) && bytes > MAX_RESPONSE_BYTES) {
        throw malformed('response too large');
      }
    }

    let text: string;
    try {
      text = await response.text();
    } catch (cause: unknown) {
      throw transportFailure(cause, 'body', controller.signal.aborted);
    }
    if (text.length > MAX_RESPONSE_BYTES) {
      throw malformed('response too large');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      throw malformed('response is not JSON');
    }

    const parsed = parseSystemOneResponse(payload);
    const candidateIds = new Set(options.legalMoves.map((move) => move.id));
    if (!candidateIds.has(parsed.choice)) {
      throw new ApiError(
        'http',
        'Jev chose a move that was not among the legal moves it was offered. The move was not played.',
        { code: 'invalid-provider-selection', status: 502 },
      );
    }

    const probabilities = filterProbabilities(parsed.probabilities, candidateIds);
    const latencyMs = Math.max(0, Date.now() - startedAt);
    return {
      provider: 'jev',
      model: parsed.model ?? model,
      selectedId: parsed.choice,
      ...(probabilities === undefined ? {} : { probabilities }),
      ...(parsed.confidence === undefined ? {} : { confidence: parsed.confidence }),
      latencyMs: Math.min(120_000, latencyMs),
      ...(parsed.inputTokens === undefined ? {} : { inputTokens: parsed.inputTokens }),
    };
  } finally {
    clearTimeout(timer);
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
