/**
 * The provider registry, as the application uses it.
 *
 * The registry is built once per environment. It is cheap to build - it
 * reads a handful of environment variables and constructs four adapters - but
 * building it per request would mean re-reading configuration on every call,
 * so it is cached instead.
 */

import { createProviderRegistry, type ProviderRegistry } from '../providers/index.js';
import { readNumber, type WorkerEnv } from '../env.js';

/** The default hard timeout for an outbound provider request. */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 8000;

const registries = new WeakMap<object, ProviderRegistry>();

/** The provider registry for an environment. */
export function providerRegistryFor(env: WorkerEnv): ProviderRegistry {
  const existing = registries.get(env);
  if (existing !== undefined) {
    return existing;
  }
  const registry = createProviderRegistry(env);
  registries.set(env, registry);
  return registry;
}

/** The hard timeout applied to every outbound provider request. */
export function providerTimeoutMs(env: WorkerEnv): number {
  return readNumber(env.PROVIDER_TIMEOUT_MS, DEFAULT_PROVIDER_TIMEOUT_MS, {
    min: 1,
    max: 120_000,
  });
}
