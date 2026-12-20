/**
 * The landing screen.
 *
 * This is where the player chooses an opponent and offers their own key, so
 * the rules that matter here are: the button is never enabled when the game
 * cannot start, the key field is emptied as soon as the key is taken over,
 * and the screen never offers a way to play that the deployment cannot
 * serve.
 */

import type { ProviderDescriptor } from '@jevs-gambit/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCatalogue, type ProviderCatalogue } from '../state/providers.js';
import {
  collectLanding,
  LandingScreen,
  type LandingCallbacks,
  type LandingElements,
  type LandingModel,
} from './landing.js';
import {
  FakeEvent,
  installFakeDom,
  type FakeDom,
  type FakeElement,
} from './timeline/testing/fake-dom.js';

/** The identifiers the landing screen drives. */
const ELEMENT_IDS = [
  'landing-options',
  'landing-unavailable',
  'landing-color-white',
  'landing-color-black',
  'landing-style-balanced',
  'landing-style-defensive',
  'landing-style-aggressive',
  'landing-style-note',
  'landing-byok',
  'landing-api-key',
  'landing-account-id',
  'landing-account-id-field',
  'landing-byok-status',
  'landing-clear-key',
  'landing-keep-signed-in',
  'play-button',
  'landing-note',
] as const;

/** The identifiers, as a union the tests can index with. */
type ElementId = (typeof ELEMENT_IDS)[number];

/** A provider descriptor with the given fields. */
function descriptor(overrides: Partial<ProviderDescriptor> & { id: ProviderDescriptor['id'] }) {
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

/**
 * A fixture catalogue carrying both a sponsored and a bring-your-own-key
 * option, so the landing screen's handling of each mode stays covered even
 * though the production catalogue does not repeat a sponsored provider.
 */
const CATALOGUE: ProviderCatalogue = {
  options: [
    {
      id: 'sponsored:jev',
      provider: 'jev',
      mode: 'sponsored',
      providerLabel: 'Jev (TypeSafe)',
      title: 'Play Jev (TypeSafe)',
      description: 'This deployment pays for each decision. You do not need a key of your own.',
      requiresApiKey: false,
      requiresAccountId: false,
      models: ['model-1'],
    },
    {
      id: 'byok:jev',
      provider: 'jev',
      mode: 'byok',
      providerLabel: 'Jev (TypeSafe)',
      title: 'Use my own Jev (TypeSafe) key',
      description: 'This provider needs your key. The deployment pays nothing.',
      requiresApiKey: true,
      requiresAccountId: false,
      models: ['model-1'],
    },
    {
      id: 'sponsored:mock',
      provider: 'mock',
      mode: 'sponsored',
      providerLabel: 'Mock (deterministic)',
      title: 'Play the free demo - Mock (deterministic)',
      description:
        'A deterministic mock model: it answers by a fixed rule, makes no network call and costs nothing. It is not a real model, and the interface says so wherever it appears.',
      requiresApiKey: false,
      requiresAccountId: false,
      models: ['model-1'],
    },
  ],
  unavailable: [],
  demoMode: false,
};

/** The catalogue of a deployment that can only offer the free mock. */
const MOCK_ONLY: ProviderCatalogue = buildCatalogue(
  [
    descriptor({
      id: 'openai',
      label: 'OpenAI Decisions',
      configured: false,
      supportsByok: false,
    }),
    descriptor({ id: 'mock', label: 'Mock (deterministic)', billable: false, supportsByok: false }),
  ],
  false,
);

let dom: FakeDom;
/** The fake elements, by identifier. */
let fake: Record<ElementId, FakeElement>;
/** The same elements, as the landing screen sees them. */
let elements: LandingElements;
let callbacks: LandingCallbacks;

/** Builds the markup the landing screen expects. */
function buildMarkup(): void {
  const body = dom.document.body;
  const built = {} as Record<ElementId, FakeElement>;
  for (const id of ELEMENT_IDS) {
    const tag =
      id === 'landing-color-white' ||
      id === 'landing-color-black' ||
      id === 'landing-style-balanced' ||
      id === 'landing-style-defensive' ||
      id === 'landing-style-aggressive' ||
      id === 'landing-api-key' ||
      id === 'landing-account-id' ||
      id === 'landing-keep-signed-in'
        ? 'input'
        : id === 'play-button' || id === 'landing-clear-key'
          ? 'button'
          : 'div';
    const element = dom.document.createElement(tag);
    element.id = id;
    body.append(element);
    built[id] = element;
  }
  fake = built;
}

/** The landing model, with the given overrides. */
function model(overrides: Partial<LandingModel> = {}): LandingModel {
  return {
    catalogue: CATALOGUE,
    selectedOptionId: null,
    humanColor: 'white',
    style: 'balanced',
    loading: false,
    busy: false,
    error: null,
    note: null,
    hasKey: false,
    keepSignedIn: false,
    ...overrides,
  };
}

beforeEach(() => {
  dom = installFakeDom();
  buildMarkup();
  elements = collectLanding(dom.document as unknown as Document);
  callbacks = {
    onSelectOption: vi.fn(),
    onSelectColor: vi.fn(),
    onSelectStyle: vi.fn(),
    onSubmitKey: vi.fn(),
    onClearKey: vi.fn(),
    onKeepSignedInChange: vi.fn(),
    onPlay: vi.fn(),
  };
});

afterEach(() => {
  dom.restore();
});

describe('collectLanding', () => {
  it('finds every element the screen drives', () => {
    expect(fake['landing-options'].getAttribute('id')).toBe('landing-options');
    expect(fake['play-button'].getAttribute('id')).toBe('play-button');
  });

  it('refuses to build when the page is missing an element', () => {
    for (const child of [...dom.document.body.children]) {
      child.remove();
    }

    expect(() => collectLanding(dom.document as unknown as Document)).toThrow(
      /missing the element #landing-options/,
    );
  });
});

describe('the option list', () => {
  it('builds one radio button per way to play', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev' }));

    const inputs = fake['landing-options'].querySelectorAll('input');
    expect(inputs).toHaveLength(CATALOGUE.options.length);
    expect(inputs.map((input) => input.getAttribute('value'))).toEqual(
      CATALOGUE.options.map((option) => option.id),
    );
  });

  it('ticks the option the player chose', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev' }));

    const inputs = fake['landing-options'].querySelectorAll('input');
    expect(inputs.find((input) => input.getAttribute('value') === 'sponsored:jev')?.checked).toBe(
      true,
    );
    expect(inputs.find((input) => input.getAttribute('value') === 'byok:jev')?.checked).toBe(false);
  });

  it('says which options are free and which need a key', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model());

    const badges = fake['landing-options']
      .querySelectorAll('span')
      .filter((element) => element.className.includes('provider__badge'));
    expect(badges.map((badge) => badge.textContent)).toEqual(['Free', 'Your key', 'Free']);
  });

  it('tells the application when the player chooses an option', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());

    const input = fake['landing-options'].querySelectorAll('input')[0];
    input?.dispatchEvent(new FakeEvent({ type: 'change', target: input }));

    expect(callbacks.onSelectOption).toHaveBeenCalledWith(CATALOGUE.options[0]?.id);
  });

  it('remembers the option the player chose', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev' }));

    expect(screen.selectedOptionId).toBe('byok:jev');
  });
});

describe('the providers that cannot be played', () => {
  it('are hidden when there are none', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model());

    expect(fake['landing-unavailable'].hidden).toBe(true);
    expect(fake['landing-unavailable'].children).toHaveLength(0);
  });

  it('are listed with the reason they cannot be played', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ catalogue: MOCK_ONLY }));

    expect(fake['landing-unavailable'].hidden).toBe(false);
    expect(fake['landing-unavailable'].children).toHaveLength(1);
    expect(fake['landing-unavailable'].textContent).toContain('OpenAI Decisions');
    expect(fake['landing-unavailable'].textContent).toContain('cannot be played here');
  });
});

describe('the side the player will play', () => {
  it('ticks the side the model says the player will play', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ humanColor: 'black' }));

    expect(fake['landing-color-black'].checked).toBe(true);
    expect(fake['landing-color-white'].checked).toBe(false);
  });

  it('tells the application when the player picks White', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());
    fake['landing-color-white'].checked = true;

    fake['landing-color-white'].dispatchEvent(
      new FakeEvent({ type: 'change', target: fake['landing-color-white'] }),
    );

    expect(callbacks.onSelectColor).toHaveBeenCalledWith('white');
  });

  it('tells the application when the player picks Black', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());
    fake['landing-color-black'].checked = true;

    fake['landing-color-black'].dispatchEvent(
      new FakeEvent({ type: 'change', target: fake['landing-color-black'] }),
    );

    expect(callbacks.onSelectColor).toHaveBeenCalledWith('black');
  });
});

describe('the play button', () => {
  it('is disabled until an opponent has been chosen', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model());

    expect(fake['play-button'].disabled).toBe(true);
    expect(fake['landing-note'].textContent).toBe('Choose an opponent to play.');
  });

  it('is enabled once a sponsored opponent has been chosen', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev' }));

    expect(fake['play-button'].disabled).toBe(false);
    expect(fake['play-button'].textContent).toBe('Play');
  });

  it("is disabled while the deployment's answer is on its way", () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev', loading: true }));

    expect(fake['play-button'].disabled).toBe(true);
    expect(fake['landing-note'].textContent).toContain('Asking this deployment');
  });

  it('is disabled while the game is being created', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev', busy: true }));

    expect(fake['play-button'].disabled).toBe(true);
    expect(fake['play-button'].textContent).toBe('Starting...');
    expect(fake['play-button'].getAttribute('aria-busy')).toBe('true');
  });

  it('is disabled when the chosen option needs a key that is not held', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev' }));

    expect(fake['play-button'].disabled).toBe(true);
    expect(fake['landing-note'].textContent).toContain('Enter your Jev (TypeSafe) key');
  });

  it('is enabled once the key is held', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev', hasKey: true }));

    expect(fake['play-button'].disabled).toBe(false);
  });

  it('tells the application when the player starts a game', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'sponsored:jev' }));

    fake['play-button'].dispatchEvent(
      new FakeEvent({ type: 'click', target: fake['play-button'] }),
    );

    expect(callbacks.onPlay).toHaveBeenCalledTimes(1);
  });

  it('says who opens the game when the player plays Black', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev', humanColor: 'black' }));

    expect(fake['landing-note'].textContent).toContain('You play Black');
  });

  it('shows the failure when there is one', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev', error: 'The server said no.' }));

    expect(fake['landing-note'].textContent).toBe('The server said no.');
    expect(fake['landing-note'].classList.contains('landing__note--error')).toBe(true);
  });
});

describe('the bring-your-own-key form', () => {
  it('is hidden while the chosen option needs no key', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'sponsored:jev' }));

    expect(fake['landing-byok'].hidden).toBe(true);
  });

  it('is shown while the chosen option needs a key', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev' }));

    expect(fake['landing-byok'].hidden).toBe(false);
  });

  it('asks for an account identifier only when the provider needs one', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev' }));

    expect(fake['landing-account-id-field'].hidden).toBe(true);
    expect(fake['landing-account-id'].required).toBe(false);
  });

  it('says that a key is held when one is', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ selectedOptionId: 'byok:jev', hasKey: true }));

    expect(fake['landing-byok-status'].textContent).toContain('held in this tab');
    expect(fake['landing-clear-key'].hidden).toBe(false);
  });

  it('empties the key field when the option changes', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev' }));
    fake['landing-api-key'].value = 'sk-typed-by-hand';
    fake['landing-account-id'].value = 'acct-1';

    screen.render(model({ selectedOptionId: 'sponsored:jev' }));
    screen.render(model({ selectedOptionId: 'byok:jev' }));

    expect(fake['landing-api-key'].value).toBe('');
    expect(fake['landing-account-id'].value).toBe('');
  });

  it('hands the key over and empties the field', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev' }));
    fake['landing-api-key'].value = 'sk-visitor-key';

    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    expect(callbacks.onSubmitKey).toHaveBeenCalledWith('sk-visitor-key', '');
  });

  it('hands the account identifier over as well', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev' }));
    fake['landing-api-key'].value = 'sk-visitor-key';
    fake['landing-account-id'].value = 'acct-1';

    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    expect(callbacks.onSubmitKey).toHaveBeenCalledWith('sk-visitor-key', 'acct-1');
  });

  it('refuses a key that is too short and says why', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev' }));
    fake['landing-api-key'].value = 'short';

    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    expect(callbacks.onSubmitKey).not.toHaveBeenCalled();
    expect(fake['landing-byok-status'].textContent).toContain('at least');
    expect(fake['landing-api-key'].getAttribute('aria-invalid')).toBe('true');
    expect(dom.document.activeElement).toBe(fake['landing-api-key']);
  });

  it('clears the invalid marker once a valid key is accepted', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev' }));
    fake['landing-api-key'].value = 'short';
    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    fake['landing-api-key'].value = 'sk-visitor-key';
    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    expect(fake['landing-api-key'].getAttribute('aria-invalid')).toBeNull();
    expect(callbacks.onSubmitKey).toHaveBeenCalledWith('sk-visitor-key', '');
  });

  it('marks the option list busy while the deployment is being asked', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ loading: true }));
    expect(fake['landing-options'].getAttribute('aria-busy')).toBe('true');

    screen.render(model({ loading: false }));
    expect(fake['landing-options'].getAttribute('aria-busy')).toBe('false');
  });

  it('refuses a key when no option is chosen', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());
    fake['landing-api-key'].value = 'sk-visitor-key';

    fake['landing-byok'].dispatchEvent(
      new FakeEvent({ type: 'submit', target: fake['landing-byok'] }),
    );

    expect(callbacks.onSubmitKey).not.toHaveBeenCalled();
  });

  it('empties the fields and tells the application when the key is forgotten', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model({ selectedOptionId: 'byok:jev', hasKey: true }));
    fake['landing-api-key'].value = 'sk-visitor-key';
    fake['landing-account-id'].value = 'acct-1';

    fake['landing-clear-key'].dispatchEvent(
      new FakeEvent({ type: 'click', target: fake['landing-clear-key'] }),
    );

    expect(callbacks.onClearKey).toHaveBeenCalledTimes(1);
    expect(fake['landing-api-key'].value).toBe('');
    expect(fake['landing-account-id'].value).toBe('');
  });

  it('empties the key field on request', () => {
    const screen = new LandingScreen(elements, callbacks);
    fake['landing-api-key'].value = 'sk-visitor-key';

    screen.clearKeyField();

    expect(fake['landing-api-key'].value).toBe('');
  });
});

describe('the "keep me signed in on this tab" choice', () => {
  it('reflects the choice the model carries', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ keepSignedIn: true }));

    expect(fake['landing-keep-signed-in'].checked).toBe(true);
  });

  it('tells the application when the player changes it', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());
    fake['landing-keep-signed-in'].checked = true;

    fake['landing-keep-signed-in'].dispatchEvent(
      new FakeEvent({ type: 'change', target: fake['landing-keep-signed-in'] }),
    );

    expect(callbacks.onKeepSignedInChange).toHaveBeenCalledWith(true);
  });
});

describe("Jev's style", () => {
  it('is balanced by default, with a note that explains it', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model());

    expect(fake['landing-style-balanced'].checked).toBe(true);
    expect(fake['landing-style-defensive'].checked).toBe(false);
    expect(fake['landing-style-aggressive'].checked).toBe(false);
    expect(fake['landing-style-note'].textContent).toBe('Balanced - flexible, sensible play.');
  });

  it('checks the style the model carries and updates the note', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ style: 'defensive' }));

    expect(fake['landing-style-defensive'].checked).toBe(true);
    expect(fake['landing-style-balanced'].checked).toBe(false);
    expect(fake['landing-style-note'].textContent).toBe(
      'Defensive - protects the king and material.',
    );
  });

  it('explains the aggressive style', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ style: 'aggressive' }));

    expect(fake['landing-style-aggressive'].checked).toBe(true);
    expect(fake['landing-style-note'].textContent).toBe(
      'Aggressive - hunts checks, captures and attacks.',
    );
  });

  it('tells the application when the player picks each style', () => {
    const screen = new LandingScreen(elements, callbacks);
    screen.render(model());

    for (const [id, style] of [
      ['landing-style-balanced', 'balanced'],
      ['landing-style-defensive', 'defensive'],
      ['landing-style-aggressive', 'aggressive'],
    ] as const) {
      fake[id].checked = true;
      fake[id].dispatchEvent(new FakeEvent({ type: 'change', target: fake[id] }));
      expect(callbacks.onSelectStyle).toHaveBeenLastCalledWith(style);
    }
  });
});

describe('the colour the player picks', () => {
  it('is white by default', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model());

    expect(fake['landing-color-white'].checked).toBe(true);
    expect(fake['landing-color-black'].checked).toBe(false);
  });

  it('is the colour the model carries', () => {
    const screen = new LandingScreen(elements, callbacks);

    screen.render(model({ humanColor: 'black' }));

    expect(fake['landing-color-black'].checked).toBe(true);
  });
});
