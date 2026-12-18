/**
 * The providers this deployment can offer, and how each one can be played.
 *
 * `GET /api/providers` describes every provider the server knows about: its
 * label, whether it can rank alternatives, whether a visitor may bring
 * their own key, whether it needs an account identifier, and — the part
 * that matters most — whether **this deployment** can actually reach it.
 *
 * From those facts this module builds the list of *play options* the
 * landing screen shows. An option is one way to start a game:
 *
 *  - **sponsored** — the deployment pays for the decisions, and the player
 *    needs no key of their own;
 *  - **byok** — the player brings their own key, and the deployment pays
 *    nothing.
 *
 * A provider that is neither reachable nor willing to take a visitor's key
 * gets **no** option: the interface says why it cannot be played and what
 * the player can do instead. There is never a Play button that cannot work.
 */

import type { ProviderDescriptor, ProviderId } from '@jevs-gambit/contracts';

/** How a game is paid for. */
export type PlayMode =
  /** The deployment's own credential pays for the decisions. */
  | 'sponsored'
  /** The player's own credential pays for the decisions. */
  | 'byok';

/** One way to start a game. */
export interface PlayOption {
  /** A stable identifier: `<mode>:<provider>`. */
  readonly id: string;
  /** The provider this option plays against. */
  readonly provider: ProviderId;
  /** Whether the deployment or the player pays. */
  readonly mode: PlayMode;
  /** The provider's own name, as the server gives it. */
  readonly providerLabel: string;
  /** The heading of the option. */
  readonly title: string;
  /** What the option means for the player. */
  readonly description: string;
  /** Whether the option asks for a key. */
  readonly requiresApiKey: boolean;
  /** Whether the option asks for an account identifier as well. */
  readonly requiresAccountId: boolean;
  /** The models this provider may answer under. */
  readonly models: readonly string[];
}

/** A provider that cannot be played here, and why. */
export interface UnavailableProvider {
  /** The provider's identifier. */
  readonly provider: ProviderId;
  /** The provider's own name, as the server gives it. */
  readonly providerLabel: string;
  /** Why it cannot be played on this deployment. */
  readonly reason: string;
}

/** Everything the landing screen needs to describe the deployment. */
export interface ProviderCatalogue {
  /** The ways a game can be started here. */
  readonly options: readonly PlayOption[];
  /** The providers that cannot be played here, and why. */
  readonly unavailable: readonly UnavailableProvider[];
  /** True when the deployment has no billable credential of its own. */
  readonly demoMode: boolean;
}

/**
 * The label of a provider, as the server gives it.
 *
 * The label is the server's, not ours: `jev` is "Jev (TypeSafe)" and
 * `mock` is "Mock (deterministic)". Nothing in the interface may call the
 * mock "Jev", so the label always comes from the descriptor.
 */
export function providerLabelFor(
  providers: readonly { readonly id: ProviderId; readonly label: string }[],
  id: ProviderId,
): string {
  const descriptor = providers.find((provider) => provider.id === id);
  return descriptor?.label ?? id;
}

/** The descriptor of a provider, if this deployment offers it. */
export function findProvider(
  providers: readonly ProviderDescriptor[],
  id: ProviderId,
): ProviderDescriptor | undefined {
  return providers.find((provider) => provider.id === id);
}

/**
 * Builds the catalogue of play options.
 *
 * The order is the order the server gave. A deployment that already pays
 * for a real provider offers that one way to play it — the free sponsored
 * option — rather than repeating the same opponent as a second
 * bring-your-own-key card. A BYOK-only deployment (no billable provider
 * configured) shows the bring-your-own-key ways instead, because that is
 * how its visitors play. The deterministic mock is always offered.
 */
export function buildCatalogue(
  providers: readonly ProviderDescriptor[],
  demoMode: boolean,
): ProviderCatalogue {
  const options: PlayOption[] = [];
  const unavailable: UnavailableProvider[] = [];
  const hasSponsored = providers.some((descriptor) => descriptor.configured && descriptor.billable);

  for (const descriptor of providers) {
    if (descriptor.configured) {
      options.push(sponsoredOption(descriptor));
      continue;
    }
    if (descriptor.supportsByok) {
      // When the deployment pays for a real opponent there is no need to
      // ask the visitor for a second key just to see the same provider.
      if (!hasSponsored) {
        options.push(byokOption(descriptor));
      }
      continue;
    }
    unavailable.push({
      provider: descriptor.id,
      providerLabel: descriptor.label,
      reason: unavailableReason(descriptor),
    });
  }

  return { options, unavailable, demoMode };
}

/**
 * The option for a provider the deployment pays for.
 *
 * The deployment-wide demo mode is **not** consulted here: it is carried on
 * the catalogue (`catalogue.demoMode`) and given its own sentence by
 * {@link demoModeSentence}, so the two facts are never mixed into one
 * string.
 */
function sponsoredOption(descriptor: ProviderDescriptor): PlayOption {
  const free = !descriptor.billable;
  return {
    id: `sponsored:${descriptor.id}`,
    provider: descriptor.id,
    mode: 'sponsored',
    providerLabel: descriptor.label,
    title: free ? `Play the free demo — ${descriptor.label}` : `Play ${descriptor.label}`,
    description: free
      ? 'A deterministic mock model: it answers by a fixed rule, makes no network call and costs nothing. It is not a real model, and the interface says so wherever it appears.'
      : 'This deployment pays for each decision. You do not need a key of your own.',
    requiresApiKey: false,
    requiresAccountId: false,
    models: descriptor.models,
  };
}

/** The option for a provider the player pays for. */
function byokOption(descriptor: ProviderDescriptor): PlayOption {
  return {
    id: `byok:${descriptor.id}`,
    provider: descriptor.id,
    mode: 'byok',
    providerLabel: descriptor.label,
    title: `Use my own ${descriptor.label} key`,
    description: descriptor.requiresAccountId
      ? 'This provider needs your key and your account identifier. The deployment pays nothing.'
      : 'This provider needs your key. The deployment pays nothing.',
    requiresApiKey: true,
    requiresAccountId: descriptor.requiresAccountId,
    models: descriptor.models,
  };
}

/** Why a provider that cannot be reached cannot be played here. */
function unavailableReason(descriptor: ProviderDescriptor): string {
  if (descriptor.billable) {
    return `This deployment has no ${descriptor.label} credential, and ${descriptor.label} does not accept a visitor's key, so it cannot be played here. Play the free demo instead.`;
  }
  return `This deployment cannot reach ${descriptor.label}, so it cannot be played here. Play the free demo instead.`;
}

/**
 * The description of a provider's availability, in one sentence.
 *
 * This is the honest version of "Play": either the deployment can serve
 * the provider, or it cannot, and the interface says which.
 */
export function availabilitySentence(descriptor: ProviderDescriptor): string {
  if (descriptor.configured) {
    return descriptor.billable
      ? 'Available — this deployment pays for each decision.'
      : 'Available — free, and deterministic.';
  }
  if (descriptor.supportsByok) {
    return 'Not available on this deployment — bring your own key to play it.';
  }
  return unavailableReason(descriptor);
}

/**
 * The description of the demo mode, when the deployment is in it.
 *
 * Demo mode means the deployment holds no billable credential of its own,
 * so every real provider has to be paid for by the player. The mock is
 * still free, and it is still a mock.
 */
export function demoModeSentence(): string {
  return 'This deployment holds no provider credential of its own, so it is in demo mode: play the free deterministic mock, or bring your own key for a real provider.';
}
