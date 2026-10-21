/**
 * Typed provider failures.
 *
 * Every adapter funnels its failures through this module so that the rest of
 * the worker only ever sees a {@link ProviderError} with a known `kind`.
 *
 * Two rules are enforced here:
 *
 *  1. A provider error message never contains a credential, an
 *     `Authorization` header or a raw response body. Only a status code, a
 *     bounded schema-issue description and a sanitised token are allowed.
 *  2. Untrusted strings that are echoed into a message are passed through
 *     {@link safeToken}, so a provider cannot smuggle arbitrary content (or a
 *     reflected secret) into the logs through an error message.
 */

import { ProviderError, type ProviderErrorKind, type ProviderId } from '@jevs-gambit/contracts';

/** Options accepted when constructing a {@link ProviderError}. */
export interface ProviderErrorOptions {
  readonly retryable?: boolean;
  readonly cause?: unknown;
}

/** Creates a {@link ProviderError}. */
export function providerError(
  kind: ProviderErrorKind,
  provider: ProviderId,
  message: string,
  options: ProviderErrorOptions = {},
): ProviderError {
  return new ProviderError(kind, provider, message, {
    retryable: options.retryable ?? false,
    cause: options.cause,
  });
}

/** Type guard for {@link ProviderError}. */
export function isProviderError(value: unknown): value is ProviderError {
  return value instanceof ProviderError;
}

/**
 * A conservative allowlist for short, structural tokens (move ids, schema
 * field names). Anything else is replaced, so a provider cannot use an error
 * message as a channel.
 */
const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9._-]{1,48}$/;

/**
 * Returns `value` when it is a short structural token, and a placeholder
 * otherwise. Used for every untrusted string that reaches an error message.
 */
export function safeToken(value: string): string {
  return SAFE_TOKEN_PATTERN.test(value) ? value : '<redacted>';
}

/** The structural subset of a schema issue that is safe to describe. */
export interface SchemaIssue {
  readonly path: PropertyKey[];
  readonly code: string;
}

/**
 * Renders schema issues as a bounded, sanitised string.
 *
 * Issue paths are attacker-controlled in principle, so every path segment is
 * reduced to a safe token and the list is truncated.
 */
export function describeIssues(issues: readonly SchemaIssue[]): string {
  const described = issues.slice(0, 5).map((issue) => {
    const path = issue.path
      .map((segment) => {
        const text = typeof segment === 'symbol' ? 'symbol' : String(segment);
        return safeToken(text);
      })
      .join('.');
    return `${path === '' ? '<root>' : path}:${safeToken(issue.code)}`;
  });
  return described.join('; ');
}

/** The provider is not configured with a usable credential. */
export function notConfiguredError(provider: ProviderId, missing: string): ProviderError {
  return providerError(
    'not-configured',
    provider,
    `provider is not configured: ${safeToken(missing)} is missing`,
  );
}

/** The requested model is not in this build's allowlist for the provider. */
export function invalidModelError(
  provider: ProviderId,
  requested: string,
  allowed: readonly string[],
): ProviderError {
  const permitted = allowed.map((model) => safeToken(model)).join(', ');
  return providerError(
    'unknown',
    provider,
    `requested model "${safeToken(requested)}" is not in the allowlist for this provider (${permitted})`,
  );
}

/** The provider answered with a choice that is not one of the candidates. */
export function invalidSelectionError(
  provider: ProviderId,
  choice: string,
  candidateCount: number,
): ProviderError {
  return providerError(
    'invalid-selection',
    provider,
    `provider selected "${safeToken(choice)}", which is not one of the ${candidateCount} candidate moves offered`,
  );
}

/** The provider response could not be parsed or did not match the schema. */
export function malformedResponseError(provider: ProviderId, detail: string): ProviderError {
  return providerError('malformed-response', provider, `provider response was unusable: ${detail}`);
}

/** The candidate set cannot be represented in the provider's request format. */
export function unusableCandidateSetError(
  provider: ProviderId,
  count: number,
  limit: number,
): ProviderError {
  return providerError(
    'unknown',
    provider,
    `candidate set of ${count} moves cannot be offered to this provider (limit ${limit})`,
  );
}
