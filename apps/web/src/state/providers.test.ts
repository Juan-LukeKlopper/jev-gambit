/**
 * The catalogue of ways to play.
 *
 * The catalogue is built from what the *deployment* says it can serve, and
 * the one rule it must never break is: there is never a Play button that
 * cannot work. A provider the deployment can neither pay for nor let the
 * visitor pay for gets no option at all, and the interface says why.
 */

import type { ProviderDescriptor, ProviderId } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  availabilitySentence,
  buildCatalogue,
  demoModeSentence,
  findProvider,
  providerLabelFor,
} from './providers.js';

/** A provider descriptor with the given fields. */
function descriptor(
  overrides: Partial<ProviderDescriptor> & { id: ProviderId },
): ProviderDescriptor {
  return {
    label: 'A Provider',
    supportsProbabilities: true,
    supportsByok: true,
    requiresAccountId: false,
    models: ['model-1'],
    billable: true,
    configured: true,
    ...overrides,
  };
}

/** The descriptors a deployment with a sponsored Jev and a free mock would have. */
const DESCRIPTORS: readonly ProviderDescriptor[] = [
  descriptor({ id: 'jev', label: 'Jev (TypeSafe)' }),
  descriptor({ id: 'mock', label: 'Mock (deterministic)', billable: false, supportsByok: false }),
];

describe('providerLabelFor', () => {
  it('uses the label the server gave', () => {
    expect(providerLabelFor(DESCRIPTORS, 'mock')).toBe('Mock (deterministic)');
  });

  it('falls back to the identifier when the provider is unknown', () => {
    expect(providerLabelFor(DESCRIPTORS, 'clef')).toBe('clef');
  });
});

describe('findProvider', () => {
  it('finds the descriptor of a provider', () => {
    expect(findProvider(DESCRIPTORS, 'jev')?.label).toBe('Jev (TypeSafe)');
  });

  it('returns nothing for a provider the deployment does not offer', () => {
    expect(findProvider(DESCRIPTORS, 'openai')).toBeUndefined();
  });
});

describe('buildCatalogue', () => {
  it('offers the sponsored way to play a configured provider', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    const sponsored = catalogue.options.find((option) => option.id === 'sponsored:jev');
    expect(sponsored).toBeDefined();
    expect(sponsored?.provider).toBe('jev');
    expect(sponsored?.mode).toBe('sponsored');
    expect(sponsored?.requiresApiKey).toBe(false);
    expect(sponsored?.providerLabel).toBe('Jev (TypeSafe)');
  });

  it('offers the bring-your-own-key way when the deployment cannot sponsor the provider', () => {
    const catalogue = buildCatalogue(
      [descriptor({ id: 'jev', label: 'Jev (TypeSafe)', configured: false })],
      true,
    );

    const byok = catalogue.options.find((option) => option.id === 'byok:jev');
    expect(byok).toBeDefined();
    expect(byok?.mode).toBe('byok');
    expect(byok?.requiresApiKey).toBe(true);
    expect(byok?.requiresAccountId).toBe(false);
  });

  it('does not offer a duplicate bring-your-own-key option for a sponsored provider', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    expect(catalogue.options.map((option) => option.id)).toEqual([
      'sponsored:jev',
      'sponsored:mock',
    ]);
  });

  it('answers the same whether the configured provider accepts keys or not', () => {
    const notByok = descriptor({
      id: 'jev',
      label: 'Jev (TypeSafe)',
      supportsByok: false,
    });
    const catalogue = buildCatalogue([notByok, ...DESCRIPTORS.slice(1)], false);

    expect(catalogue.options.map((option) => option.id)).toEqual([
      'sponsored:jev',
      'sponsored:mock',
    ]);
  });

  it('does not offer a bring-your-own-key way for a provider that refuses one', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    expect(catalogue.options.some((option) => option.id === 'byok:mock')).toBe(false);
  });

  it('calls the free provider what the server calls it', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    const mock = catalogue.options.find((option) => option.provider === 'mock');
    expect(mock?.providerLabel).toBe('Mock (deterministic)');
    expect(mock?.title).toContain('Mock (deterministic)');
    // The mock is never called "Jev".
    expect(mock?.title).not.toContain('Jev');
    expect(mock?.description).toContain('not a real model');
  });

  it('offers no way to play a provider the deployment cannot reach', () => {
    const unreachable = descriptor({
      id: 'openai',
      label: 'OpenAI Decisions',
      configured: false,
      supportsByok: false,
    });

    const catalogue = buildCatalogue([unreachable], false);

    expect(catalogue.options).toHaveLength(0);
    expect(catalogue.unavailable).toHaveLength(1);
    expect(catalogue.unavailable[0]?.provider).toBe('openai');
    expect(catalogue.unavailable[0]?.reason).toContain('OpenAI Decisions');
  });

  it('offers only the bring-your-own-key way for a provider the deployment cannot reach but will accept a key for', () => {
    const unreachable = descriptor({
      id: 'openai',
      label: 'OpenAI Decisions',
      configured: false,
      supportsByok: true,
    });

    const catalogue = buildCatalogue([unreachable], false);

    expect(catalogue.options.map((option) => option.id)).toEqual(['byok:openai']);
    expect(catalogue.unavailable).toHaveLength(0);
  });

  it('says that an account identifier is needed when the provider needs one', () => {
    const clef = descriptor({
      id: 'clef',
      label: 'Clef (Cloudflare)',
      configured: false,
      supportsByok: true,
      requiresAccountId: true,
    });

    const catalogue = buildCatalogue([clef], false);

    const byok = catalogue.options[0];
    expect(byok?.requiresAccountId).toBe(true);
    expect(byok?.description).toContain('account identifier');
  });

  it('carries the demo mode on the catalogue', () => {
    expect(buildCatalogue(DESCRIPTORS, true).demoMode).toBe(true);
    expect(buildCatalogue(DESCRIPTORS, false).demoMode).toBe(false);
  });

  it('keeps the order the server gave', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    expect(catalogue.options.map((option) => option.provider)).toEqual(['jev', 'mock']);
  });

  it('lists the models the provider may answer under', () => {
    const catalogue = buildCatalogue(DESCRIPTORS, false);

    expect(catalogue.options[0]?.models).toEqual(['model-1']);
  });
});

describe('availabilitySentence', () => {
  it('says that a sponsored provider is available', () => {
    const sentence = availabilitySentence(descriptor({ id: 'jev' }));

    expect(sentence).toContain('this deployment pays');
  });

  it('says that the free provider is free', () => {
    const sentence = availabilitySentence(
      descriptor({ id: 'mock', billable: false, supportsByok: false }),
    );

    expect(sentence).toContain('free');
  });

  it('says that a bring-your-own-key provider is not available here', () => {
    const sentence = availabilitySentence(
      descriptor({ id: 'openai', configured: false, supportsByok: true }),
    );

    expect(sentence).toContain('bring your own key');
  });

  it('says why a provider that cannot be reached cannot be played', () => {
    const sentence = availabilitySentence(
      descriptor({ id: 'openai', configured: false, supportsByok: false, billable: false }),
    );

    expect(sentence).toContain('cannot reach');
  });

  it('says that a billable provider is missing its credential', () => {
    const sentence = availabilitySentence(
      descriptor({ id: 'openai', configured: false, supportsByok: false, billable: true }),
    );

    expect(sentence).toContain('has no A Provider credential');
  });
});

describe('demoModeSentence', () => {
  it('names the demo mode and what it means', () => {
    const sentence = demoModeSentence();

    expect(sentence).toContain('demo mode');
    expect(sentence).toContain('bring your own key');
  });
});
