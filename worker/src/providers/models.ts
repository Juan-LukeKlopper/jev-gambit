/**
 * Model allowlists.
 *
 * The set of models a build may request is fixed per provider. A model name
 * that is not on the list is refused before any request is made — this is
 * what stops a caller from steering the deployment at an arbitrary upstream
 * model, and what keeps the `model` field in the response meaningful.
 *
 * The allowlists are deliberately small and are the same lists that the
 * public provider descriptor advertises.
 */

import type { ProviderId } from '@jevs-gambit/contracts';
import { invalidModelError } from './errors.js';

/** Models this build may request from TypeSafe Jev. */
export const JEV_MODELS = ['jev-latest', 'jev-preview'] as const;

/** The model requested when no override is configured. */
export const JEV_DEFAULT_MODEL = 'jev-latest';

/** Models this build may request from Cloudflare Clef. */
export const CLEF_MODELS = ['clef-flash', 'clef'] as const;

/** The model requested when no override is configured. */
export const CLEF_DEFAULT_MODEL = 'clef-flash';

/** Models this build may request from OpenAI Decisions. */
export const OPENAI_MODELS = ['gpt-6-luna'] as const;

/** The model requested when no override is configured. */
export const OPENAI_DEFAULT_MODEL = 'gpt-6-luna';

/**
 * Validates the model the caller asked for against the provider's allowlist.
 *
 * The caller is expected to have validated this already; this is the
 * adapter's own refusal to forward an unexpected model name.
 */
export function resolveModel(
  requested: string,
  allowlist: readonly string[],
  provider: ProviderId,
): string {
  if (!allowlist.includes(requested)) {
    throw invalidModelError(provider, requested, allowlist);
  }
  return requested;
}

/**
 * Resolves the effective model from an optional environment override.
 *
 * Returns `undefined` when the override is present but not on the allowlist,
 * which the registry treats as "this deployment cannot serve the provider".
 */
export function resolveConfiguredModel(
  override: string | undefined,
  allowlist: readonly string[],
  fallback: string,
): string | undefined {
  if (override === undefined) {
    return fallback;
  }
  const trimmed = override.trim();
  if (trimmed === '') {
    return fallback;
  }
  return allowlist.includes(trimmed) ? trimmed : undefined;
}
