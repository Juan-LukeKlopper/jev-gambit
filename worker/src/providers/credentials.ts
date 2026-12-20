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
 * A visitor's credential names the provider it was issued for. It is only
 * ever used for **that** provider: sending a Jev key to OpenAI, or an
 * account-scoped Cloudflare token to TypeSafe, would both leak a credential
 * to a service that never issued it. A mismatch is refused rather than
 * silently ignored, so the caller gets a clear error instead of a
 * confusing authentication failure from the wrong provider.
 *
 * Throws a `not-configured` {@link ProviderError} when neither source
 * supplies a usable credential - the adapter never falls back to an
 * anonymous call.
 */
export function resolveCredential(
  provider: ProviderId,
  context: DecisionContext,
  source: CredentialSource,
): ResolvedProviderCredential {
  const visitorCredential = context.credential;
  if (visitorCredential !== undefined && visitorCredential.provider !== provider) {
    throw notConfiguredError(provider, source.apiKeyEnvVar);
  }

  const visitorKey = visitorCredential?.apiKey.trim();
  if (visitorKey !== undefined && visitorKey !== '') {
    const visitorAccount = visitorCredential?.accountId?.trim();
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
