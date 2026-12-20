/**
 * A very small DOM, for the timeline panel's tests.
 *
 * The repository has no browser environment in its unit project - there is no
 * jsdom and no happy-dom, and the manifest is not this slice's to change - so
 * the panel's tests bring their own.
 *
 * This is not a browser. It is the smallest thing that can stand in for one:
 * elements with attributes, classes, children and text; a document that makes
 * elements; and events that bubble the way the panel needs them to. The
 * panel itself only uses that much, and the double is deliberately narrow so
 * that anything the panel starts relying on shows up here as a gap rather
 * than as a silent difference from a real browser.
 *
 * The one piece of browser behaviour that is emulated on purpose is the one
 * the panel's keyboard story depends on: a button activated with Enter or
 * Space produces a click, exactly as it does in a browser.
 */

/** A listener, as the double stores it. */
type Listener = (event: FakeEvent) => void;

/** What an event carries. */
export interface FakeEventInit {
  readonly type: string;
  readonly target?: FakeElement | null;
  readonly relatedTarget?: FakeElement | null;
  readonly key?: string;
  readonly shiftKey?: boolean;
  readonly bubbles?: boolean;
}

/** An event, in the shape the panel's handlers expect. */
export class FakeEvent {
  readonly type: string;
  readonly bubbles: boolean;
  target: FakeElement | null;
  relatedTarget: FakeElement | null;
  key: string;
  shiftKey: boolean;
  defaultPrevented = false;
  propagationStopped = false;

  constructor(init: FakeEventInit) {
    this.type = init.type;
    this.bubbles = init.bubbles ?? true;
    this.target = init.target ?? null;
    this.relatedTarget = init.relatedTarget ?? null;
    this.key = init.key ?? '';
    this.shiftKey = init.shiftKey ?? false;
  }

  preventDefault(): void {
    this.defaultPrevented = true;
  }

  stopPropagation(): void {
    this.propagationStopped = true;
  }
}

/** The class list of an element. */
class FakeClassList {
  readonly #element: FakeElement;

  constructor(element: FakeElement) {
    this.#element = element;
  }

  #names(): string[] {
    const value = this.#element.getAttribute('class') ?? '';
    return value.split(/\s+/).filter((name) => name !== '');
  }

  #write(names: readonly string[]): void {
    this.#element.setAttribute('class', names.join(' '));
  }

  contains(name: string): boolean {
    return this.#names().includes(name);
  }

  add(...names: string[]): void {
    const current = this.#names();
    for (const name of names) {
      if (!current.includes(name)) {
        current.push(name);
      }
    }
    this.#write(current);
  }

  remove(...names: string[]): void {
    this.#write(this.#names().filter((name) => !names.includes(name)));
  }

  toggle(name: string, force?: boolean): boolean {
    const has = this.contains(name);
    const wanted = force ?? !has;
    if (wanted) {
      this.add(name);
    } else {
      this.remove(name);
    }
    return wanted;
  }
}

/**
 * The base class of every element.
 *
 * The browser's `HTMLElement` is a global, and production code occasionally
 * checks it (`previousFocus instanceof HTMLElement`). The double therefore
 * installs its own `HTMLElement` global and makes every element an instance
 * of it, so that such a check behaves as it would in a browser.
 */
export class FakeHTMLElement {}

/** The `data-*` attributes of an element, seen as plain properties. */
export type FakeDataset = Record<string, string | undefined>;

/**
 * Builds the `dataset` view of an element.
 *
 * The view is live: writing a property writes the attribute, deleting one
 * removes it, and reading one reads it back.
 */
function datasetFor(element: FakeElement): FakeDataset {
  return new Proxy<Record<string, string | undefined>>(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== 'string') {
          return undefined;
        }
        return element.getAttribute(`data-${property}`) ?? undefined;
      },
      set: (_target, property, value) => {
        if (typeof property !== 'string') {
          return false;
        }
        element.setAttribute(`data-${property}`, String(value));
        return true;
      },
      has: (_target, property) =>
        typeof property === 'string' && element.hasAttribute(`data-${property}`),
      deleteProperty: (_target, property) => {
        if (typeof property !== 'string') {
          return false;
        }
        element.removeAttribute(`data-${property}`);
        return true;
      },
      ownKeys: () =>
        [...element.attributes.keys()]
          .filter((name) => name.startsWith('data-'))
          .map((name) => name.slice('data-'.length)),
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    },
  );
}

/**
 * Whether an element matches a selector.
 *
 * The double supports the two shapes the application uses: a tag name, and
 * the presence (or the value) of an attribute.
 */
function matchesSelector(element: FakeElement, selector: string): boolean {
  const trimmed = selector.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const name = trimmed.slice(1, -1);
    const equals = name.indexOf('=');
    if (equals === -1) {
      return element.hasAttribute(name);
    }
    const attribute = name.slice(0, equals);
    const value = name
      .slice(equals + 1)
      .replace(/^["']/, '')
      .replace(/["']$/, '');
    return element.getAttribute(attribute) === value;
  }
  return element.tagName === trimmed.toUpperCase();
}

/** One element. */
export class FakeElement extends FakeHTMLElement {
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly classList: FakeClassList;
  parentElement: FakeElement | null = null;
  hidden = false;
  disabled = false;
  /** Whether a checkbox or a radio button is ticked. */
  checked = false;
  /** Whether an input is required. */
  required = false;
  /** The tab order of a focusable element. */
  tabIndex = 0;

  readonly #document: FakeDocument;
  readonly #listeners = new Map<string, Listener[]>();
  #text = '';
  #dataset: FakeDataset | undefined;

  constructor(tagName: string, document: FakeDocument) {
    super();
    this.tagName = tagName.toUpperCase();
    this.#document = document;
    this.classList = new FakeClassList(this);
  }

  /** The value of an input, which a browser keeps in the `value` attribute. */
  get value(): string {
    return this.getAttribute('value') ?? '';
  }

  set value(value: string) {
    this.setAttribute('value', value);
  }

  /**
   * The `data-*` attributes of the element, seen as plain properties.
   *
   * `element.dataset.piece = 'w-p'` writes `data-piece="w-p"`, and
   * `delete element.dataset.piece` removes it - which is what a browser does.
   */
  get dataset(): FakeDataset {
    this.#dataset ??= datasetFor(this);
    return this.#dataset;
  }

  /** The button type, which a browser keeps as an attribute. */
  get type(): string {
    return this.getAttribute('type') ?? '';
  }

  set type(value: string) {
    this.setAttribute('type', value);
  }

  /** The identifier, which a browser keeps as an attribute. */
  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  set id(value: string) {
    this.setAttribute('id', value);
  }

  // ── Text and classes ────────────────────────────────────────────────────

  get textContent(): string {
    if (this.children.length === 0) {
      return this.#text;
    }
    return this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    for (const child of this.children.splice(0)) {
      child.parentElement = null;
    }
    this.#text = value;
  }

  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  // ── Attributes ──────────────────────────────────────────────────────────

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  // ── Finding things in the tree ───────────────────────────────────────────

  /** The first descendant that matches the selector. */
  querySelector(selector: string): FakeElement | null {
    for (const element of descendants(this)) {
      if (matchesSelector(element, selector)) {
        return element;
      }
    }
    return null;
  }

  /** Every descendant that matches the selector. */
  querySelectorAll(selector: string): FakeElement[] {
    return descendants(this).filter((element) => matchesSelector(element, selector));
  }

  // ── The tree ────────────────────────────────────────────────────────────

  append(...nodes: readonly (FakeElement | string)[]): void {
    for (const node of nodes) {
      const child = typeof node === 'string' ? this.#textNode(node) : node;
      child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }

  replaceChildren(...nodes: readonly (FakeElement | string)[]): void {
    this.textContent = '';
    this.append(...nodes);
  }

  remove(): void {
    const parent = this.parentElement;
    if (parent === null) {
      return;
    }
    const index = parent.children.indexOf(this);
    if (index >= 0) {
      parent.children.splice(index, 1);
    }
    this.parentElement = null;
  }

  contains(other: FakeElement | null): boolean {
    let node: FakeElement | null = other;
    while (node !== null) {
      if (node === this) {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  }

  // ── Events ──────────────────────────────────────────────────────────────

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.#listeners.get(type) ?? [];
    listeners.push(listener);
    this.#listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener): void {
    const listeners = this.#listeners.get(type);
    if (listeners === undefined) {
      return;
    }
    const index = listeners.indexOf(listener);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
  }

  dispatchEvent(event: FakeEvent): boolean {
    const target = event.target ?? this;
    event.target = target;
    const path: FakeElement[] = [];
    for (let node: FakeElement | null = target; node !== null; node = node.parentElement) {
      path.push(node);
    }
    const visited = event.bubbles ? path : path.slice(0, 1);
    for (const element of visited) {
      for (const listener of [...(element.#listeners.get(event.type) ?? [])]) {
        listener(event);
      }
      if (event.propagationStopped) {
        break;
      }
    }

    // A browser turns Enter and Space on a button into a click.
    if (event.type === 'keydown' && (event.key === 'Enter' || event.key === ' ')) {
      const button = path.find((element) => element.tagName === 'BUTTON');
      if (button !== undefined && !button.disabled) {
        button.dispatchEvent(new FakeEvent({ type: 'click', target: button }));
      }
    }
    return !event.defaultPrevented;
  }

  // ── Focus ───────────────────────────────────────────────────────────────

  focus(): void {
    const previous = this.#document.activeElement;
    if (previous === this) {
      return;
    }
    if (previous !== null) {
      previous.dispatchEvent(
        new FakeEvent({ type: 'focusout', target: previous, relatedTarget: this }),
      );
    }
    this.#document.activeElement = this;
    this.dispatchEvent(new FakeEvent({ type: 'focus', target: this, bubbles: false }));
    this.dispatchEvent(new FakeEvent({ type: 'focusin', target: this }));
  }

  blur(): void {
    if (this.#document.activeElement !== this) {
      return;
    }
    this.#document.activeElement = null;
    this.dispatchEvent(new FakeEvent({ type: 'focusout', target: this, relatedTarget: null }));
    this.dispatchEvent(new FakeEvent({ type: 'blur', target: this, bubbles: false }));
  }

  /** A text node, kept as an element so the tree stays uniform. */
  #textNode(text: string): FakeElement {
    const node = this.#document.createElement('#text');
    node.textContent = text;
    return node;
  }
}

/** The document. */
export class FakeDocument {
  activeElement: FakeElement | null = null;

  /** The root of the document's tree. */
  readonly root: FakeElement;

  readonly #body: FakeElement;

  constructor() {
    this.root = this.createElement('html');
    this.#body = this.createElement('body');
    this.root.append(this.#body);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }

  /** The body of the document, which is the same element every time. */
  get body(): FakeElement {
    return this.#body;
  }

  /** The element with the given identifier, if the document has one. */
  getElementById(id: string): FakeElement | null {
    for (const element of descendants(this.root)) {
      if (element.getAttribute('id') === id) {
        return element;
      }
    }
    return null;
  }
}

/** A media query list, so the panel can ask about the motion preference. */
export class FakeMediaQueryList {
  readonly media: string;
  matches: boolean;

  readonly #listeners = new Map<string, (() => void)[]>();

  constructor(media: string, matches: boolean) {
    this.media = media;
    this.matches = matches;
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.#listeners.get(type) ?? [];
    listeners.push(listener);
    this.#listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: () => void): void {
    const listeners = this.#listeners.get(type);
    if (listeners === undefined) {
      return;
    }
    const index = listeners.indexOf(listener);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
  }

  /** Change the preference and tell the listeners, as a browser would. */
  set(matches: boolean): void {
    this.matches = matches;
    for (const listener of [...(this.#listeners.get('change') ?? [])]) {
      listener();
    }
  }
}

/** The fake window the panel sees. */
export interface FakeWindow {
  matchMedia(query: string): FakeMediaQueryList;
}

/** The handle a test keeps. */
export interface FakeDom {
  readonly document: FakeDocument;
  readonly window: FakeWindow;
  readonly media: FakeMediaQueryList;
  /** Put the real globals back. */
  restore(): void;
}

/**
 * Installs the fake DOM as the global one.
 *
 * The globals are put back when the test is done, so no test can leak a
 * document into the next one.
 */
export function installFakeDom(options?: { readonly reducedMotion?: boolean }): FakeDom {
  const document = new FakeDocument();
  const media = new FakeMediaQueryList(
    '(prefers-reduced-motion: reduce)',
    options?.reducedMotion ?? false,
  );
  const window: FakeWindow = {
    matchMedia: () => media,
  };

  const globals = globalThis as unknown as {
    document?: Document;
    window?: Window & typeof globalThis;
    HTMLElement?: typeof FakeHTMLElement;
  };
  const previousDocument = globals.document;
  const previousWindow = globals.window;
  const previousHTMLElement = globals.HTMLElement;
  globals.document = document as unknown as Document;
  globals.window = window as unknown as Window & typeof globalThis;
  // The browser's `HTMLElement` is a global; production code checks it.
  globals.HTMLElement = FakeHTMLElement;

  return {
    document,
    window,
    media,
    restore: () => {
      globals.document = previousDocument;
      globals.window = previousWindow;
      globals.HTMLElement = previousHTMLElement;
    },
  };
}

// ── Finding things in the tree ─────────────────────────────────────────────

/** Every descendant of an element, in document order. */
export function descendants(root: FakeElement): FakeElement[] {
  const found: FakeElement[] = [];
  const walk = (element: FakeElement): void => {
    for (const child of element.children) {
      found.push(child);
      walk(child);
    }
  };
  walk(root);
  return found;
}

/** Every descendant that matches a predicate. */
export function findAll(
  root: FakeElement,
  predicate: (element: FakeElement) => boolean,
): FakeElement[] {
  return descendants(root).filter(predicate);
}

/** The first descendant with the given attribute, optionally with a value. */
export function findByAttribute(
  root: FakeElement,
  name: string,
  value?: string,
): FakeElement | null {
  for (const element of descendants(root)) {
    if (!element.hasAttribute(name)) {
      continue;
    }
    if (value === undefined || element.getAttribute(name) === value) {
      return element;
    }
  }
  return null;
}

/** Every descendant with the given attribute value. */
export function findAllByAttribute(root: FakeElement, name: string, value: string): FakeElement[] {
  return findAll(root, (element) => element.getAttribute(name) === value);
}
