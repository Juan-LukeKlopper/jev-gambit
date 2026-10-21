/**
 * Decision-provider contracts.
 *
 * The whole point of this layer is that chess-core and the board renderer never
 * learn what a provider's wire format looks like. A provider returns a
 * candidate identifier; the server checks that identifier against the
 * server-generated legal set and applies it. Adding a provider must not
 * require touching the rules engine or the renderer.
 */

import { z } from 'zod';
import {
  decisionInputSchema,
  decisionResultSchema,
  type DecisionInput,
  type DecisionResult,
} from './chess.js';

/**
 * The fixed allowlist of decision providers.
 *
 * This is an enum, not a free string, and the server rejects anything not
 * listed here. There is deliberately no way for a client to name an upstream
 * URL, a model endpoint or a provider that is not in this set.
 */
export const providerIdSchema = z.enum(['jev', 'clef', 'openai', 'mock']);
export type ProviderId = z.infer<typeof providerIdSchema>;

/** Static, public description of a provider's capabilities. */
export interface ProviderCapabilities {
  /** Stable identifier, matching {@link providerIdSchema}. */
  readonly id: ProviderId;
  /** Human-readable name for the UI. */
  readonly label: string;
  /** Whether the provider returns a probability distribution over candidates. */
  readonly supportsProbabilities: boolean;
  /** Whether a visitor may supply their own credential for this provider. */
  readonly supportsByok: boolean;
  /** Whether the provider additionally requires an account identifier. */
  readonly requiresAccountId: boolean;
  /** Model identifiers this build is allowed to request. */
  readonly models: readonly string[];
  /** Whether calls are billable (and therefore subject to quotas). */
  readonly billable: boolean;
}

/**
 * A credential supplied by a visitor ("bring your own key").
 *
 * The credential is held in volatile memory only. It is never written to
 * storage, never logged, never returned to the client, and never included in
 * telemetry. It exists for the lifetime of one request.
 */
export const visitorCredentialSchema = z
  .object({
    provider: providerIdSchema.exclude(['mock']),
    apiKey: z.string().min(8).max(512),
    /** Required only by providers that address a specific account. */
    accountId: z.string().min(1).max(64).optional(),
  })
  .strict();
export type VisitorCredential = z.infer<typeof visitorCredentialSchema>;

/** A credential resolved by the server for a single outbound call. */
export interface ResolvedCredential {
  /**
   * The provider this credential was issued for.
   *
   * It travels with the credential so that the adapter can refuse to send a
   * key to a provider that never issued it. A visitor's Jev key must never
   * reach OpenAI.
   */
  readonly provider: ProviderId;
  readonly apiKey: string;
  readonly accountId?: string;
}

/**
 * Per-call context handed to an adapter.
 *
 * `signal` is aborted when the request times out or the client disconnects.
 * Adapters must honour it.
 */
export interface DecisionContext {
  readonly requestId: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  /** Present when the visitor supplied their own credential. */
  readonly credential?: ResolvedCredential;
  /** Model identifier to request, already validated against the allowlist. */
  readonly model: string;
}

/**
 * The single interface every decision provider implements.
 *
 * Implementations must:
 *  - never throw raw provider errors upward (map to {@link ProviderError});
 *  - never return a `selectedId` that was not in `input.legalMoves`;
 *  - honour `context.signal`;
 *  - treat every byte of the provider response as untrusted input.
 */
export interface DecisionAdapter {
  readonly providerId: ProviderId;
  readonly capabilities: ProviderCapabilities;
  decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult>;
}

/** Typed provider failure modes. Every adapter maps its wire errors onto these. */
export type ProviderErrorKind =
  | 'authentication'
  | 'rate-limited'
  | 'timeout'
  | 'unavailable'
  | 'malformed-response'
  | 'invalid-selection'
  | 'not-configured'
  | 'unknown';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly provider: ProviderId;
  readonly retryable: boolean;

  constructor(
    kind: ProviderErrorKind,
    provider: ProviderId,
    message: string,
    options: { retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProviderError';
    this.kind = kind;
    this.provider = provider;
    this.retryable = options.retryable ?? false;
  }
}

/** Re-exported so adapters do not need to import the chess module directly. */
export { decisionInputSchema, decisionResultSchema };
export type { DecisionInput, DecisionResult };
