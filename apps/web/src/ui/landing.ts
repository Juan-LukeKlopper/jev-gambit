/**
 * The landing screen: the real choice of opponent.
 *
 * The application does not hard-code a provider. It asks the deployment
 * what it can serve (`GET /api/providers`) and shows the player exactly
 * that:
 *
 *  - the **free demo**, which is the deterministic mock, labelled as the
 *    mock it is;
 *  - every provider the deployment can pay for, marked as sponsored;
 *  - every provider that will take a visitor's key, marked as self-funded;
 *  - and, for anything else, an honest sentence about why it cannot be
 *    played here and what the player can do instead.
 *
 * There is never a Play button that cannot work: the button is disabled
 * only while the deployment's answer is still on its way, and the reason
 * is always on screen next to it.
 *
 * The BYOK form is here too. The key is typed into a password field, is
 * handed to the application (which keeps it in memory), and the field is
 * emptied as soon as it is accepted - the browser never keeps a copy.
 */

import type { Color, JevStyle } from '@jevs-gambit/contracts';

import { validateCredential } from '../state/credentials.js';
import type { PlayOption, ProviderCatalogue } from '../state/providers.js';
import { describeStyle } from './attribution.js';

/** What the landing screen does when the player uses it. */
export interface LandingCallbacks {
  /** The player chose a way to play. */
  readonly onSelectOption: (optionId: string) => void;
  /** The player chose a side. */
  readonly onSelectColor: (color: Color) => void;
  /** The player chose how Jev should play. */
  readonly onSelectStyle: (style: JevStyle) => void;
  /** The player offered a key. It is handed over and the field is emptied. */
  readonly onSubmitKey: (apiKey: string, accountId: string) => void;
  /** The player asked for the key to be forgotten. */
  readonly onClearKey: () => void;
  /** The player changed the "keep me signed in" choice. */
  readonly onKeepSignedInChange: (keep: boolean) => void;
  /** The player asked to start a game. */
  readonly onPlay: () => void;
}

/** Everything the landing screen shows. */
export interface LandingModel {
  /** The ways a game can be started on this deployment. */
  readonly catalogue: ProviderCatalogue;
  /** The option the player has chosen. */
  readonly selectedOptionId: string | null;
  /** The side the player will play. */
  readonly humanColor: Color;
  /** How Jev should play. */
  readonly style: JevStyle;
  /** True while the deployment's answer is still on its way. */
  readonly loading: boolean;
  /** True while a game is being created. */
  readonly busy: boolean;
  /** The failure to show, if there is one. */
  readonly error: string | null;
  /** The note under the button. */
  readonly note: string | null;
  /** Whether a key is held for the selected option. */
  readonly hasKey: boolean;
  /** Whether the player asked to be remembered on this tab. */
  readonly keepSignedIn: boolean;
}

/** The elements the landing screen drives. */
export interface LandingElements {
  /** Where the provider list is built. */
  readonly options: HTMLElement;
  /** Where the unavailable providers are listed. */
  readonly unavailable: HTMLElement;
  /** The side the player will play. */
  readonly white: HTMLInputElement;
  /** The side the player will play. */
  readonly black: HTMLInputElement;
  /** How Jev should play. */
  readonly styleBalanced: HTMLInputElement;
  /** How Jev should play. */
  readonly styleDefensive: HTMLInputElement;
  /** How Jev should play. */
  readonly styleAggressive: HTMLInputElement;
  /** The sentence explaining the chosen style. */
  readonly styleNote: HTMLElement;
  /** The form that takes the visitor's key. */
  readonly byok: HTMLElement;
  /** The key field. */
  readonly apiKey: HTMLInputElement;
  /** The account identifier field. */
  readonly accountId: HTMLInputElement;
  /** The account identifier field's label. */
  readonly accountIdField: HTMLElement;
  /** What the form says about the key. */
  readonly byokStatus: HTMLElement;
  /** The button that forgets the key. */
  readonly clearKey: HTMLButtonElement;
  /** The "keep me signed in on this tab" choice. */
  readonly keepSignedIn: HTMLInputElement;
  /** The button that starts the game. */
  readonly play: HTMLButtonElement;
  /** The note under the button. */
  readonly note: HTMLElement;
}

/**
 * Finds the elements the landing screen drives.
 *
 * @throws Error when the page does not contain the expected markup, which
 * is a build error rather than something to work around at runtime.
 */
export function collectLanding(root: Document): LandingElements {
  const need = <T extends Element>(id: string): T => {
    const element = root.getElementById(id);
    if (element === null) {
      throw new Error(`The page is missing the element #${id}.`);
    }
    return element as unknown as T;
  };
  return {
    options: need<HTMLElement>('landing-options'),
    unavailable: need<HTMLElement>('landing-unavailable'),
    white: need<HTMLInputElement>('landing-color-white'),
    black: need<HTMLInputElement>('landing-color-black'),
    styleBalanced: need<HTMLInputElement>('landing-style-balanced'),
    styleDefensive: need<HTMLInputElement>('landing-style-defensive'),
    styleAggressive: need<HTMLInputElement>('landing-style-aggressive'),
    styleNote: need<HTMLElement>('landing-style-note'),
    byok: need<HTMLElement>('landing-byok'),
    apiKey: need<HTMLInputElement>('landing-api-key'),
    accountId: need<HTMLInputElement>('landing-account-id'),
    accountIdField: need<HTMLElement>('landing-account-id-field'),
    byokStatus: need<HTMLElement>('landing-byok-status'),
    clearKey: need<HTMLButtonElement>('landing-clear-key'),
    keepSignedIn: need<HTMLInputElement>('landing-keep-signed-in'),
    play: need<HTMLButtonElement>('play-button'),
    note: need<HTMLElement>('landing-note'),
  };
}

/** Draws the landing screen from the application state. */
export class LandingScreen {
  readonly #elements: LandingElements;
  readonly #callbacks: LandingCallbacks;
  /** The signature of the option list currently on screen. */
  #optionsKey = '';
  /** The option the player has chosen. */
  #selectedOptionId: string | null = null;
  /** The option the player has chosen, as the catalogue describes it. */
  #selectedOption: PlayOption | null = null;
  /** The option whose details are on screen. */
  #byokOptionId: string | null = null;

  constructor(elements: LandingElements, callbacks: LandingCallbacks) {
    this.#elements = elements;
    this.#callbacks = callbacks;

    this.#elements.white.addEventListener('change', () => {
      if (this.#elements.white.checked) {
        this.#callbacks.onSelectColor('white');
      }
    });
    this.#elements.black.addEventListener('change', () => {
      if (this.#elements.black.checked) {
        this.#callbacks.onSelectColor('black');
      }
    });
    this.#wireStyle(this.#elements.styleBalanced, 'balanced');
    this.#wireStyle(this.#elements.styleDefensive, 'defensive');
    this.#wireStyle(this.#elements.styleAggressive, 'aggressive');
    this.#elements.play.addEventListener('click', () => {
      this.#callbacks.onPlay();
    });
    this.#elements.keepSignedIn.addEventListener('change', () => {
      this.#callbacks.onKeepSignedInChange(this.#elements.keepSignedIn.checked);
    });
    this.#elements.clearKey.addEventListener('click', () => {
      this.clearKeyField();
      this.#callbacks.onClearKey();
    });
    this.#elements.byok.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submitKey();
    });
  }

  /** Redraw the landing screen from the model. */
  render(model: LandingModel): void {
    this.#elements.options.setAttribute('aria-busy', model.loading ? 'true' : 'false');
    this.#renderOptions(model);
    this.#renderUnavailable(model);
    this.#renderColor(model);
    this.#renderStyle(model);
    this.#renderByok(model);
    this.#renderKeepSignedIn(model);
    this.#renderPlay(model);
  }

  /** The option the player has chosen. */
  get selectedOptionId(): string | null {
    return this.#selectedOptionId;
  }

  /** Empties the key field, so the browser keeps no copy of the key. */
  clearKeyField(): void {
    this.#elements.apiKey.value = '';
    this.#elements.accountId.value = '';
    this.#elements.apiKey.removeAttribute('aria-invalid');
    this.#elements.accountId.removeAttribute('aria-invalid');
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  /** The list of ways to play. */
  #renderOptions(model: LandingModel): void {
    const key = model.catalogue.options
      .map((option) => `${option.id}|${option.title}|${option.description}`)
      .join('||');
    if (key !== this.#optionsKey) {
      this.#optionsKey = key;
      this.#buildOptions(model.catalogue.options);
    }
    for (const input of this.#elements.options.querySelectorAll('input')) {
      const value = input.getAttribute('value');
      input.checked = value !== null && value === model.selectedOptionId;
    }
    this.#selectedOptionId = model.selectedOptionId;
    this.#selectedOption =
      model.catalogue.options.find((option) => option.id === model.selectedOptionId) ?? null;
  }

  /** Builds the option list from scratch. */
  #buildOptions(options: readonly PlayOption[]): void {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'providers__group';

    const legend = document.createElement('legend');
    legend.className = 'providers__legend';
    legend.textContent = 'Who do you play?';
    fieldset.append(legend);

    for (const option of options) {
      const label = document.createElement('label');
      label.className = 'provider';
      label.dataset.optionId = option.id;

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'jev-provider';
      input.value = option.id;
      input.className = 'provider__input';
      input.addEventListener('change', () => {
        this.#callbacks.onSelectOption(option.id);
      });

      const body = document.createElement('span');
      body.className = 'provider__body';

      const title = document.createElement('span');
      title.className = 'provider__title';
      title.textContent = option.title;

      const badge = document.createElement('span');
      badge.className = `provider__badge provider__badge--${option.mode}`;
      badge.textContent = option.mode === 'byok' ? 'Your key' : 'Free';

      const description = document.createElement('span');
      description.className = 'provider__description';
      description.textContent = option.description;

      body.append(title, badge, description);
      label.append(input, body);
      fieldset.append(label);
    }

    this.#elements.options.replaceChildren(fieldset);
  }

  /** The providers that cannot be played here, and why. */
  #renderUnavailable(model: LandingModel): void {
    const items = model.catalogue.unavailable.map((entry) => {
      const item = document.createElement('li');
      item.className = 'providers__unavailable-item';
      const name = document.createElement('span');
      name.className = 'providers__unavailable-name';
      name.textContent = entry.providerLabel;
      const reason = document.createElement('span');
      reason.className = 'providers__unavailable-reason';
      reason.textContent = entry.reason;
      item.append(name, reason);
      return item;
    });
    this.#elements.unavailable.replaceChildren(...items);
    this.#elements.unavailable.hidden = items.length === 0;
  }

  /** The side the player will play. */
  #renderColor(model: LandingModel): void {
    this.#elements.white.checked = model.humanColor === 'white';
    this.#elements.black.checked = model.humanColor === 'black';
  }

  /** How Jev will play, and what that means. */
  #renderStyle(model: LandingModel): void {
    const style: JevStyle = model.style ?? 'balanced';
    this.#elements.styleBalanced.checked = style === 'balanced';
    this.#elements.styleDefensive.checked = style === 'defensive';
    this.#elements.styleAggressive.checked = style === 'aggressive';
    this.#elements.styleNote.textContent = describeStyle(style);
  }

  /** Wires one of the style radios. */
  #wireStyle(input: HTMLInputElement, style: JevStyle): void {
    input.addEventListener('change', () => {
      if (input.checked) {
        this.#callbacks.onSelectStyle(style);
      }
    });
  }

  /** The bring-your-own-key form. */
  #renderByok(model: LandingModel): void {
    const option = model.catalogue.options.find(
      (candidate) => candidate.id === model.selectedOptionId,
    );
    const needsKey = option?.requiresApiKey === true;
    this.#elements.byok.hidden = !needsKey;
    if (!needsKey || option === undefined) {
      this.#byokOptionId = null;
      return;
    }
    if (this.#byokOptionId !== option.id) {
      this.#byokOptionId = option.id;
      this.#elements.byokStatus.textContent = '';
      this.clearKeyField();
    }
    this.#elements.accountIdField.hidden = !option.requiresAccountId;
    this.#elements.accountId.required = option.requiresAccountId;
    this.#elements.clearKey.hidden = !model.hasKey;
    if (model.hasKey) {
      this.#elements.byokStatus.textContent = `A key for ${option.providerLabel} is held in this tab's memory. It is sent with each request that needs it, and it is never stored by the browser.`;
    }
  }

  /** The "keep me signed in on this tab" choice. */
  #renderKeepSignedIn(model: LandingModel): void {
    this.#elements.keepSignedIn.checked = model.keepSignedIn;
  }

  /** The play button and the note under it. */
  #renderPlay(model: LandingModel): void {
    const option = model.catalogue.options.find(
      (candidate) => candidate.id === model.selectedOptionId,
    );
    const ready =
      !model.loading &&
      !model.busy &&
      option !== undefined &&
      (!option.requiresApiKey || model.hasKey);

    this.#elements.play.disabled = !ready;
    this.#elements.play.textContent = model.busy ? 'Starting...' : 'Play';
    this.#elements.play.setAttribute('aria-busy', model.busy ? 'true' : 'false');

    const note = model.error ?? model.note ?? defaultNote(model, option);
    this.#elements.note.textContent = note;
    this.#elements.note.classList.toggle('landing__note--error', model.error !== null);
  }

  // ── Behaviour ────────────────────────────────────────────────────────────

  /** Takes the key from the form and hands it over. */
  #submitKey(): void {
    const option = this.#currentOption();
    if (option === null) {
      return;
    }
    const apiKey = this.#elements.apiKey.value;
    const accountId = this.#elements.accountId.value;
    const problem = validateCredential(
      { apiKey, ...(accountId === '' ? {} : { accountId }) },
      option.requiresAccountId,
    );
    if (problem !== null) {
      this.#markInvalid(problem.field);
      const field = problem.field === 'apiKey' ? this.#elements.apiKey : this.#elements.accountId;
      field.focus();
      this.#elements.byokStatus.textContent = problem.message;
      return;
    }
    this.#elements.apiKey.removeAttribute('aria-invalid');
    this.#elements.accountId.removeAttribute('aria-invalid');
    this.#elements.byokStatus.textContent = '';
    this.#callbacks.onSubmitKey(apiKey, accountId);
  }

  /** Marks the field with the validation problem, for assistive technology. */
  #markInvalid(field: 'apiKey' | 'accountId'): void {
    this.#elements.apiKey.removeAttribute('aria-invalid');
    this.#elements.accountId.removeAttribute('aria-invalid');
    if (field === 'apiKey') {
      this.#elements.apiKey.setAttribute('aria-invalid', 'true');
    } else {
      this.#elements.accountId.setAttribute('aria-invalid', 'true');
    }
  }

  /** The option the player has chosen. */
  #currentOption(): PlayOption | null {
    return this.#selectedOption;
  }
}

/** The note shown under the button when there is nothing to say. */
function defaultNote(model: LandingModel, option: PlayOption | undefined): string {
  if (model.loading) {
    return 'Asking this deployment what it can serve...';
  }
  if (option === undefined) {
    return 'Choose an opponent to play.';
  }
  if (option.mode === 'byok' && !model.hasKey) {
    return `Enter your ${option.providerLabel} key to play it.`;
  }
  if (model.humanColor === 'black') {
    return 'You play Black, so the model opens the game.';
  }
  return `You play White. ${option.providerLabel} answers with its own choice.`;
}
