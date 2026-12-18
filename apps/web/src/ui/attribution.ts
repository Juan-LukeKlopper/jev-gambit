/**
 * Who actually played.
 *
 * The interface must never claim that Jev played a move when it was the
 * mock that did. So every sentence that names the player of a turn is built
 * here, from the **provider's own label** — the one the server sent in
 * `GET /api/providers` — and never from a hard-coded name.
 *
 *  - `jev`  → "Jev (TypeSafe)", short name "Jev"
 *  - `mock` → "Mock (deterministic)", short name "Mock"
 *
 * The demo mode is named as the demo mode, in every place it appears.
 */

import type { Alternative, DecisionSummary, JevStyle, ProviderId } from '@jevs-gambit/contracts';

import { providerLabelFor } from '../state/providers.js';

/** How Jev plays, in a sentence, for the choice on the landing screen and the game panel. */
export function describeStyle(style: JevStyle): string {
  switch (style) {
    case 'balanced':
      return 'Balanced — flexible, sensible play.';
    case 'defensive':
      return 'Defensive — protects the king and material.';
    case 'aggressive':
      return 'Aggressive — hunts checks, captures and attacks.';
  }
}

/**
 * The short name of a provider, for use in a sentence.
 *
 * "Jev (TypeSafe)" becomes "Jev" and "Mock (deterministic)" becomes
 * "Mock"; a label without a parenthetical is used as it is. The short name
 * is never used on its own to identify the provider — the full label is
 * always shown too.
 */
export function providerShortName(label: string): string {
  const match = /^(.*?)\s*\([^()]*\)\s*$/.exec(label);
  const name = match?.[1]?.trim();
  return name === undefined || name === '' ? label : name;
}

/** The provider that answered, and its label, from the decision itself. */
export interface Attribution {
  /** The provider's identifier, e.g. `mock`. */
  readonly providerId: ProviderId;
  /** The provider's own label, e.g. "Mock (deterministic)". */
  readonly label: string;
  /** The short name used in sentences, e.g. "Mock". */
  readonly shortName: string;
}

/**
 * Works out who played.
 *
 * The decision carries the provider that answered, which is the truth: it
 * is the provider the server actually called. The label comes from the
 * deployment's provider list, so the interface says "Jev (TypeSafe)" and
 * "Mock (deterministic)" exactly as the server names them.
 */
export function attributionFor(
  providers: readonly { readonly id: ProviderId; readonly label: string }[],
  providerId: ProviderId,
): Attribution {
  const label = providerLabelFor(providers, providerId);
  return { providerId, label, shortName: providerShortName(label) };
}
/**
 * The sentence about the model's last decision.
 *
 * The percentages are the model's preference between the legal moves it
 * was offered. They are never described as a chance of winning, and they
 * are only shown when the provider actually returned a distribution.
 */
export function describeDecision(
  decision: DecisionSummary | null,
  alternatives: readonly Alternative[],
  attribution: Attribution,
): string {
  if (decision === null) {
    return '';
  }
  const selected = alternatives.find((alternative) => alternative.id === decision.selectedId);
  const played = selected?.san ?? decision.selectedId;
  const parts: string[] = [];
  parts.push(`${attribution.shortName} played ${played} using ${decision.model}.`);
  if (attribution.providerId === 'mock') {
    parts.push('That is a deterministic mock model, not a real one.');
  }
  parts.push(`That decision took ${decision.latencyMs} ms.`);
  if (decision.hasProbabilities && alternatives.length > 0) {
    const shown = alternatives
      .slice(0, 4)
      .map(
        (alternative) =>
          `${alternative.san} — ${Math.round(alternative.probability * 100)}% preference`,
      )
      .join(', ');
    parts.push(`${attribution.shortName} preference between the moves it was offered: ${shown}.`);
  } else if (alternatives.length > 0) {
    parts.push(
      `${attribution.shortName} did not rank the alternatives, so they are shown in the order the server returned them.`,
    );
  }
  return parts.join(' ');
}

/**
 * The note that says who the player is playing.
 *
 * It names the provider and says who is paying, because "sponsored" and
 * "self-funded" are different promises.
 */
export function describeOpponent(
  attribution: Attribution,
  mode: 'sponsored' | 'byok',
  style?: JevStyle,
): string {
  const isMock = attribution.providerId === 'mock';
  const payer =
    mode === 'byok'
      ? 'You are paying for each decision with your own key.'
      : isMock
        ? 'The free demo is deterministic: it makes no network call and costs nothing.'
        : 'This deployment is paying for each decision.';
  const kind = isMock ? 'a deterministic mock model, not a real one' : 'a real decision model';
  // The mock and every real provider follow the chosen style; the label
  // names Jev only when Jev is the opponent.
  const styleLead = attribution.providerId === 'jev' ? "Jev's style" : 'Style';
  const styleLine = !isMock && style !== undefined ? `${styleLead}: ${describeStyle(style)} ` : '';
  return `Opponent: ${attribution.label} — ${kind}. ${styleLine}${payer}`;
}
