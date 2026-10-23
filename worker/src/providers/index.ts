/**
 * The provider surface of the worker.
 *
 * Everything the server needs in order to talk to a decision provider is
 * exported from here: the registry factory, the individual adapters, and the
 * static model allowlists.
 *
 * The registry is the only thing the rest of the worker should need to know:
 * it hands out adapters by id, it describes the providers for the public
 * `/api/providers` response, and it reports whether the deployment is in
 * demo mode.
 */

import type { DecisionAdapter, ProviderDescriptor, ProviderId } from '@jevs-gambit/contracts';
import { readString, type WorkerEnv } from '../env.js';
import { createClefAdapter, CLEF_CAPABILITIES } from './clef.js';
import { createJevAdapter, JEV_CAPABILITIES } from './jev.js';
import { createMockAdapter, MOCK_CAPABILITIES, MOCK_DEFAULT_MODEL } from './mock.js';
import {
  CLEF_DEFAULT_MODEL,
  CLEF_MODELS,
  JEV_DEFAULT_MODEL,
  JEV_MODELS,
  OPENAI_DEFAULT_MODEL,
  OPENAI_MODELS,
  resolveConfiguredModel,
} from './models.js';
import { createOpenAiAdapter, OPENAI_CAPABILITIES } from './openai.js';
import type { FetchLike } from './http.js';

/** The providers, in the order they are advertised. */
export const PROVIDER_IDS: readonly ProviderId[] = ['jev', 'clef', 'openai', 'mock'];

/** The registry the server talks to. */
export interface ProviderRegistry {
  /** The adapter for a provider id, or `undefined` for an unknown id. */
  get(id: ProviderId): DecisionAdapter | undefined;
  /** Public, static description of every provider, for the client. */
  list(): ProviderDescriptor[];
  /** False when the provider's required credentials are missing. */
  isConfigured(id: ProviderId): boolean;
  /** True when no billable credential is configured: the app is in demo mode. */
  demoMode(): boolean;
  /**
   * The model this deployment will request for a provider.
   *
   * The server should pass this value as `context.model`; it honours the
   * `TYPESAFE_MODEL` and `OPENAI_MODEL` overrides.
   */
  modelFor(id: ProviderId): string;
}

/** Options for {@link createProviderRegistry}. */
export interface ProviderRegistryOptions {
  /** Overrides the global `fetch` for every adapter; used by tests. */
  readonly fetchImpl?: FetchLike | undefined;
}

/** Creates the provider registry for a deployment. */
export function createProviderRegistry(
  env: WorkerEnv,
  options: ProviderRegistryOptions = {},
): ProviderRegistry {
  const adapters = new Map<ProviderId, DecisionAdapter>([
    ['jev', createJevAdapter({ env, fetchImpl: options.fetchImpl })],
    ['clef', createClefAdapter({ env, fetchImpl: options.fetchImpl })],
    ['openai', createOpenAiAdapter({ env, fetchImpl: options.fetchImpl })],
    ['mock', createMockAdapter()],
  ]);

  const typesafeModel = resolveConfiguredModel(
    readString(env.TYPESAFE_MODEL),
    JEV_MODELS,
    JEV_DEFAULT_MODEL,
  );
  const openAiModel = resolveConfiguredModel(
    readString(env.OPENAI_MODEL),
    OPENAI_MODELS,
    OPENAI_DEFAULT_MODEL,
  );

  const isConfigured = (id: ProviderId): boolean => {
    switch (id) {
      case 'jev':
        return readString(env.TYPESAFE_API_KEY) !== undefined && typesafeModel !== undefined;
      case 'clef':
        return (
          readString(env.CLOUDFLARE_API_TOKEN) !== undefined &&
          readString(env.CLOUDFLARE_ACCOUNT_ID) !== undefined
        );
      case 'openai':
        return readString(env.OPENAI_API_KEY) !== undefined && openAiModel !== undefined;
      case 'mock':
        return true;
      default:
        return false;
    }
  };

  const modelFor = (id: ProviderId): string => {
    switch (id) {
      case 'jev':
        return typesafeModel ?? JEV_DEFAULT_MODEL;
      case 'clef':
        return CLEF_DEFAULT_MODEL;
      case 'openai':
        return openAiModel ?? OPENAI_DEFAULT_MODEL;
      case 'mock':
        return MOCK_DEFAULT_MODEL;
      default:
        return MOCK_DEFAULT_MODEL;
    }
  };

  const descriptor = (id: ProviderId): ProviderDescriptor => {
    switch (id) {
      case 'jev':
        return {
          id: 'jev',
          label: JEV_CAPABILITIES.label,
          supportsProbabilities: JEV_CAPABILITIES.supportsProbabilities,
          supportsByok: JEV_CAPABILITIES.supportsByok,
          requiresAccountId: JEV_CAPABILITIES.requiresAccountId,
          models: [...JEV_MODELS],
          billable: JEV_CAPABILITIES.billable,
          configured: isConfigured('jev'),
        };
      case 'clef':
        return {
          id: 'clef',
          label: CLEF_CAPABILITIES.label,
          supportsProbabilities: CLEF_CAPABILITIES.supportsProbabilities,
          supportsByok: CLEF_CAPABILITIES.supportsByok,
          requiresAccountId: CLEF_CAPABILITIES.requiresAccountId,
          models: [...CLEF_MODELS],
          billable: CLEF_CAPABILITIES.billable,
          configured: isConfigured('clef'),
        };
      case 'openai':
        return {
          id: 'openai',
          label: OPENAI_CAPABILITIES.label,
          supportsProbabilities: OPENAI_CAPABILITIES.supportsProbabilities,
          supportsByok: OPENAI_CAPABILITIES.supportsByok,
          requiresAccountId: OPENAI_CAPABILITIES.requiresAccountId,
          models: [...OPENAI_MODELS],
          billable: OPENAI_CAPABILITIES.billable,
          configured: isConfigured('openai'),
        };
      case 'mock':
        return {
          id: 'mock',
          label: MOCK_CAPABILITIES.label,
          supportsProbabilities: MOCK_CAPABILITIES.supportsProbabilities,
          supportsByok: MOCK_CAPABILITIES.supportsByok,
          requiresAccountId: MOCK_CAPABILITIES.requiresAccountId,
          models: [...MOCK_CAPABILITIES.models],
          billable: MOCK_CAPABILITIES.billable,
          configured: isConfigured('mock'),
        };
      default:
        throw new Error(`unknown provider id: ${String(id)}`);
    }
  };

  return {
    get: (id: ProviderId) => adapters.get(id),
    list: () => PROVIDER_IDS.map(descriptor),
    isConfigured,
    demoMode: () => !isConfigured('jev') && !isConfigured('clef') && !isConfigured('openai'),
    modelFor,
  };
}

export { createJevAdapter } from './jev.js';
export { createClefAdapter } from './clef.js';
export { createOpenAiAdapter } from './openai.js';
export { createMockAdapter } from './mock.js';
export { ProviderError } from '@jevs-gambit/contracts';
export type {
  DecisionAdapter,
  DecisionContext,
  DecisionInput,
  DecisionResult,
  ProviderCapabilities,
  ProviderDescriptor,
  ProviderErrorKind,
  ProviderId,
} from '@jevs-gambit/contracts';
export {
  CLEF_DEFAULT_MODEL,
  CLEF_MODELS,
  JEV_DEFAULT_MODEL,
  JEV_MODELS,
  OPENAI_DEFAULT_MODEL,
  OPENAI_MODELS,
} from './models.js';
export { MOCK_DEFAULT_MODEL, MOCK_MODELS } from './mock.js';
export { MAX_RESPONSE_BYTES, MAX_RESPONSE_BYTES_LIMIT } from './http.js';
export type {
  FetchLike,
  ProviderBodyLike,
  ProviderBodyReaderLike,
  ProviderHeadersLike,
  ProviderRequestInit,
  ProviderResponseLike,
} from './http.js';
