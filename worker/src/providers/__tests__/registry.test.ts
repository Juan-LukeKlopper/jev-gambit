import { describe, expect, it } from 'vitest';
import { providerDescriptorSchema } from '@jevs-gambit/contracts';
import { createProviderRegistry } from '../index.js';
import { createJsonStub, makeContext } from './helpers.js';
import { JEV_VALID_RESPONSE } from '../fixtures/jev.js';
import { TEST_INPUT } from '../fixtures/common.js';

describe('provider registry', () => {
  it('describes every provider', () => {
    const registry = createProviderRegistry({});

    const providers = registry.list();
    expect(providers.map((provider) => provider.id)).toEqual(['jev', 'clef', 'openai', 'mock']);
    for (const provider of providers) {
      expect(providerDescriptorSchema.safeParse(provider).success).toBe(true);
    }
  });

  it('marks the billable providers as billable and the mock as free', () => {
    const registry = createProviderRegistry({});

    const byId = new Map(registry.list().map((provider) => [provider.id, provider]));
    expect(byId.get('jev')?.billable).toBe(true);
    expect(byId.get('clef')?.billable).toBe(true);
    expect(byId.get('openai')?.billable).toBe(true);
    expect(byId.get('mock')?.billable).toBe(false);
    expect(byId.get('mock')?.supportsByok).toBe(false);
    expect(byId.get('clef')?.requiresAccountId).toBe(true);
  });

  it('advertises the fixed model allowlists', () => {
    const registry = createProviderRegistry({});

    const byId = new Map(registry.list().map((provider) => [provider.id, provider]));
    expect(byId.get('jev')?.models).toEqual(['jev-latest', 'jev-preview']);
    expect(byId.get('clef')?.models).toEqual(['clef-flash', 'clef']);
    expect(byId.get('openai')?.models).toEqual(['gpt-6-luna']);
  });

  it('reports every provider as unconfigured without credentials', () => {
    const registry = createProviderRegistry({});

    expect(registry.isConfigured('jev')).toBe(false);
    expect(registry.isConfigured('clef')).toBe(false);
    expect(registry.isConfigured('openai')).toBe(false);
    expect(registry.isConfigured('mock')).toBe(true);
    expect(registry.demoMode()).toBe(true);
  });

  it('requires an account id for Cloudflare', () => {
    const registry = createProviderRegistry({ CLOUDFLARE_API_TOKEN: 'token-value-1234' });

    expect(registry.isConfigured('clef')).toBe(false);
    expect(registry.demoMode()).toBe(true);

    const withAccount = createProviderRegistry({
      CLOUDFLARE_API_TOKEN: 'token-value-1234',
      CLOUDFLARE_ACCOUNT_ID: 'acct-1',
    });
    expect(withAccount.isConfigured('clef')).toBe(true);
    expect(withAccount.demoMode()).toBe(false);
  });

  it('leaves demo mode as soon as one billable credential is present', () => {
    const registry = createProviderRegistry({ TYPESAFE_API_KEY: 'ts-value-123456' });

    expect(registry.isConfigured('jev')).toBe(true);
    expect(registry.demoMode()).toBe(false);
  });

  it('treats an out-of-allowlist model override as unconfigured', () => {
    const registry = createProviderRegistry({
      TYPESAFE_API_KEY: 'ts-value-123456',
      TYPESAFE_MODEL: 'jev-turbo',
    });

    expect(registry.isConfigured('jev')).toBe(false);
    expect(registry.modelFor('jev')).toBe('jev-latest');
  });

  it('honours a valid model override', () => {
    const registry = createProviderRegistry({
      TYPESAFE_API_KEY: 'ts-value-123456',
      TYPESAFE_MODEL: 'jev-preview',
      OPENAI_API_KEY: 'sk-value-123456',
    });

    expect(registry.modelFor('jev')).toBe('jev-preview');
    expect(registry.modelFor('openai')).toBe('gpt-6-luna');
    expect(registry.modelFor('clef')).toBe('clef-flash');
    expect(registry.modelFor('mock')).toBe('mock-deterministic');
  });

  it('hands out an adapter per provider and undefined for an unknown id', () => {
    const registry = createProviderRegistry({});

    expect(registry.get('jev')?.providerId).toBe('jev');
    expect(registry.get('clef')?.providerId).toBe('clef');
    expect(registry.get('openai')?.providerId).toBe('openai');
    expect(registry.get('mock')?.providerId).toBe('mock');
    expect(registry.get('nope' as 'jev')).toBeUndefined();
  });

  it('gives every adapter the same capabilities as its descriptor', () => {
    const registry = createProviderRegistry({});

    for (const provider of registry.list()) {
      const adapter = registry.get(provider.id);
      expect(adapter).toBeDefined();
      expect(adapter?.capabilities.id).toBe(provider.id);
      expect(adapter?.capabilities.billable).toBe(provider.billable);
      expect(adapter?.capabilities.supportsProbabilities).toBe(provider.supportsProbabilities);
      expect([...(adapter?.capabilities.models ?? [])]).toEqual(provider.models);
    }
  });

  it('passes an injected fetch implementation to the adapters', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const registry = createProviderRegistry(
      { TYPESAFE_API_KEY: 'ts-value-123456' },
      { fetchImpl: stub.fetch },
    );

    const adapter = registry.get('jev');
    expect(adapter).toBeDefined();
    if (adapter === undefined) {
      throw new Error('expected a jev adapter');
    }

    const result = await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    expect(stub.calls).toHaveLength(1);
    expect(result.provider).toBe('jev');
  });
});
