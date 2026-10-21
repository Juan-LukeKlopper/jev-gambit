/**
 * Credential resolution.
 *
 * Two sources of truth, in a fixed order:
 *
 *  1. a visitor's own key ("bring your own key"), carried on
 *     {@link DecisionContext.credential} for the lifetime of one request;
 *  2. the application-owned credential in the worker environment.
 *
 * A credential is only ever held in memory for the duration of the call. It
 * is never logged, never stored, and never returned to the client.
 */

import type { DecisionContext, ProviderId } from '@jevs-gambit/contracts';
import { notConfiguredError } from './errors.js';

/** The application-owned credential for one provider, plus the names used in errors. */
export interface CredentialSource {
  /** The application-owned API key or token, if the deployment has one. */
  readonly applicationApiKey: string | undefined;
  /** The application-owned account identifier, if the provider needs one. */
  readonly applicationAccountId?: string | undefined;
  /** Name of the environment variable holding the API key; used in error messages. */
  readonly apiKeyEnvVar: string;
  /** Name of the environment variable holding the account identifier, if any. */
  readonly accountIdEnvVar?: string;
}

/** A credential resolved for a single outbound call. */
export interface ResolvedProviderCredential {
  readonly apiKey: string;
  readonly accountId: string | undefined;
}

/**
 * Resolves the credential to use for this call.
 *
 * Throws a `not-configured` {@link ProviderError} when neither source
 * supplies one — the adapter never falls back to an anonymous call.
 */
export function resolveCredential(
  provider: ProviderId,
  context: DecisionContext,
  source: CredentialSource,
): ResolvedProviderCredential {
  const visitorKey = context.credential?.apiKey.trim();
  if (visitorKey !== undefined && visitorKey !== '') {
    const visitorAccount = context.credential?.accountId?.trim();
    return {
      apiKey: visitorKey,
      accountId: visitorAccount !== undefined && visitorAccount !== '' ? visitorAccount : undefined,
    };
  }

  if (source.applicationApiKey === undefined) {
    throw notConfiguredError(provider, source.apiKeyEnvVar);
  }

  if (source.accountIdEnvVar !== undefined && source.applicationAccountId === undefined) {
    throw notConfiguredError(provider, source.accountIdEnvVar);
  }

  return {
    apiKey: source.applicationApiKey,
    accountId: source.applicationAccountId,
  };
}
