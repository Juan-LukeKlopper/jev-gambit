/**
 * Who actually played.
 *
 * The interface must never claim that Jev played a move when it was the
 * mock that did. Every sentence that names the player of a turn is built
 * here from the **provider's own label** — the one the server sent — and
 * never from a hard-coded name. These tests pin that, and they pin that the
 * percentages are never described as a chance of winning.
 */

import type { Alternative, DecisionSummary, ProviderId } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  attributionFor,
  describeDecision,
  describeOpponent,
  describeStyle,
  providerShortName,
  type Attribution,
} from './attribution.js';

/** The providers a deployment would describe. */
const PROVIDERS: readonly { readonly id: ProviderId; readonly label: string }[] = [
  { id: 'jev', label: 'Jev (TypeSafe)' },
  { id: 'mock', label: 'Mock (deterministic)' },
  { id: 'clef', label: 'Clef (Cloudflare)' },
];

/** The attribution of the mock provider. */
const MOCK: Attribution = attributionFor(PROVIDERS, 'mock');

/** The attribution of Jev. */
const JEV: Attribution = attributionFor(PROVIDERS, 'jev');

/** A decision summary. */
function summary(overrides: Partial<DecisionSummary> = {}): DecisionSummary {
  return {
    provider: 'mock',
    model: 'jev-1.13.0',
    selectedId: 'c7c5',
    alternatives: [],
    latencyMs: 120,
    hasProbabilities: true,
    ...overrides,
  };
}

/** An alternative the model considered. */
function alternative(id: string, san: string, probability: number): Alternative {
  return { id, san, probability };
}

describe('providerShortName', () => {
  it('drops the parenthetical from a label', () => {
    expect(providerShortName('Jev (TypeSafe)')).toBe('Jev');
    expect(providerShortName('Mock (deterministic)')).toBe('Mock');
  });

  it('keeps a label that has no parenthetical', () => {
    expect(providerShortName('OpenAI Decisions')).toBe('OpenAI Decisions');
  });

  it('keeps a label whose parenthetical is empty', () => {
    expect(providerShortName('Jev ()')).toBe('Jev');
  });
});

describe('attributionFor', () => {
  it('takes the label from the deployment’s own list', () => {
    expect(attributionFor(PROVIDERS, 'mock')).toEqual({
      providerId: 'mock',
      label: 'Mock (deterministic)',
      shortName: 'Mock',
    });
  });

  it('falls back to the identifier for a provider the deployment does not list', () => {
    const attribution = attributionFor(PROVIDERS, 'openai');

    expect(attribution.label).toBe('openai');
    expect(attribution.shortName).toBe('openai');
  });
});

describe('describeDecision', () => {
  it('says nothing when there is no decision', () => {
    expect(describeDecision(null, [], MOCK)).toBe('');
  });

  it('names the provider that answered, by its short name', () => {
    const sentence = describeDecision(summary(), [], MOCK);

    expect(sentence).toContain('Mock played');
    expect(sentence).toContain('jev-1.13.0');
    expect(sentence).toContain('120 ms');
  });

  it('never calls the mock "Jev"', () => {
    const sentence = describeDecision(summary(), [], MOCK);

    expect(sentence).not.toContain('Jev');
  });

  it('says that the mock is a mock', () => {
    const sentence = describeDecision(summary(), [], MOCK);

    expect(sentence).toContain('deterministic mock model, not a real one');
  });

  it('does not call a real model a mock', () => {
    const sentence = describeDecision(summary(), [], JEV);

    expect(sentence).not.toContain('deterministic mock model');
  });

  it('names the move the provider played', () => {
    const sentence = describeDecision(summary(), [alternative('c7c5', 'c5', 0.4)], MOCK);

    expect(sentence).toContain('Mock played c5');
  });

  it('falls back to the identifier when the move is not among the alternatives', () => {
    const sentence = describeDecision(summary(), [], MOCK);

    expect(sentence).toContain('Mock played c7c5');
  });

  it('shows the preference between the moves that were offered', () => {
    const sentence = describeDecision(
      summary(),
      [
        alternative('c7c5', 'c5', 0.4),
        alternative('e7e5', 'e5', 0.35),
        alternative('g8f6', 'Nf6', 0.25),
      ],
      MOCK,
    );

    expect(sentence).toContain('40% preference');
    expect(sentence).toContain('35% preference');
    expect(sentence).toContain('25% preference');
  });

  it('never calls the percentages a chance of winning', () => {
    const sentence = describeDecision(summary(), [alternative('c7c5', 'c5', 0.4)], MOCK);

    expect(sentence).not.toContain('win');
    expect(sentence).toContain('preference');
  });

  it('shows at most four alternatives', () => {
    const sentence = describeDecision(
      summary(),
      [
        alternative('a', 'a', 0.4),
        alternative('b', 'b', 0.3),
        alternative('c', 'c', 0.2),
        alternative('d', 'd', 0.05),
        alternative('e', 'e', 0.05),
      ],
      MOCK,
    );

    expect(sentence).toContain('d — 5% preference');
    expect(sentence).not.toContain('e — 5% preference');
  });

  it('says that the alternatives were not ranked when there is no distribution', () => {
    const sentence = describeDecision(
      summary({ hasProbabilities: false }),
      [alternative('c7c5', 'c5', 0.4)],
      MOCK,
    );

    expect(sentence).toContain('did not rank the alternatives');
    expect(sentence).not.toContain('% preference');
  });

  it('says nothing about the alternatives when there are none', () => {
    const sentence = describeDecision(summary({ hasProbabilities: false }), [], MOCK);

    expect(sentence).not.toContain('did not rank the alternatives');
    expect(sentence).not.toContain('% preference');
  });
});

describe('describeStyle', () => {
  it('names the style and says what it means', () => {
    expect(describeStyle('balanced')).toBe('Balanced — flexible, sensible play.');
    expect(describeStyle('defensive')).toBe('Defensive — protects the king and material.');
    expect(describeStyle('aggressive')).toBe('Aggressive — hunts checks, captures and attacks.');
  });
});

describe('describeOpponent', () => {
  it('names the provider and says who pays for a sponsored game', () => {
    const sentence = describeOpponent(JEV, 'sponsored');

    expect(sentence).toContain('Jev (TypeSafe)');
    expect(sentence).toContain('a real decision model');
    expect(sentence).toContain('This deployment is paying');
  });

  it('names the style Jev is playing when it has one', () => {
    const sentence = describeOpponent(JEV, 'sponsored', 'aggressive');

    expect(sentence).toContain("Jev's style: Aggressive — hunts checks, captures and attacks.");
  });

  it('does not call another provider’s style Jev’s style', () => {
    const clef = attributionFor(PROVIDERS, 'clef');
    const sentence = describeOpponent(clef, 'byok', 'defensive');

    expect(sentence).toContain('Style: Defensive — protects the king and material.');
    expect(sentence).not.toContain("Jev's style");
  });

  it('never gives the mock a style it does not follow', () => {
    const sentence = describeOpponent(MOCK, 'sponsored', 'aggressive');

    expect(sentence).toContain('Mock (deterministic)');
    expect(sentence).not.toContain('style');
    expect(sentence).not.toContain('Aggressive');
  });

  it('says that the visitor pays for their own game', () => {
    const sentence = describeOpponent(JEV, 'byok');

    expect(sentence).toContain('your own key');
    expect(sentence).not.toContain('This deployment is paying');
  });

  it('says that the free demo is deterministic', () => {
    const sentence = describeOpponent(MOCK, 'sponsored');

    expect(sentence).toContain('Mock (deterministic)');
    expect(sentence).toContain('a deterministic mock model, not a real one');
    expect(sentence).toContain('costs nothing');
  });

  it('says that the visitor pays for a mock they brought their own key for', () => {
    const sentence = describeOpponent(MOCK, 'byok');

    expect(sentence).toContain('your own key');
  });
});
