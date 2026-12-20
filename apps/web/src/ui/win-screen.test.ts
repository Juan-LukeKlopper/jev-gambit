/**
 * The win screen: DOM contract, focus handling, dismissal, copy and the
 * canvas particle loop - all checked on Node with a tiny DOM double, since
 * the unit project has no browser environment.
 */

import type { GameStatus } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  describeGameOver,
  winOutcomeFor,
  WinScreen,
  type GameOverAttribution,
  type WinScreenContent,
} from './win-screen.js';

// ── A very small DOM ────────────────────────────────────────────────────────

type Listener = (event: FakeEvent) => void;

class FakeEvent {
  readonly type: string;
  readonly key: string;
  readonly shiftKey: boolean;
  defaultPrevented = false;

  constructor(type: string, init: { readonly key?: string; readonly shiftKey?: boolean } = {}) {
    this.type = type;
    this.key = init.key ?? '';
    this.shiftKey = init.shiftKey ?? false;
  }

  preventDefault(): void {
    this.defaultPrevented = true;
  }
}

class FakeContext {
  globalAlpha = 1;
  fillStyle: string | CanvasGradient | CanvasPattern = '#000';
  font = '';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  clears = 0;
  transforms = 0;
  fillRects = 0;
  arcs = 0;
  texts = 0;
  saves = 0;
  restores = 0;

  setTransform(): void {
    this.transforms += 1;
  }
  clearRect(): void {
    this.clears += 1;
  }
  save(): void {
    this.saves += 1;
  }
  restore(): void {
    this.restores += 1;
  }
  translate(): void {
    // Recorded by the particles' save/restore pair.
  }
  rotate(): void {
    // Recorded by the particles' save/restore pair.
  }
  fillRect(): void {
    this.fillRects += 1;
  }
  beginPath(): void {
    // Part of drawing a spark.
  }
  arc(): void {
    this.arcs += 1;
  }
  fill(): void {
    // Part of drawing a spark.
  }
  fillText(): void {
    this.texts += 1;
  }
}

class FakeElement {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly ownerDocument: FakeDocument;
  readonly #listeners = new Map<string, Listener[]>();
  parentElement: FakeElement | null = null;
  className = '';
  textContent: string | null = '';
  type = '';
  width = 0;
  height = 0;
  clientWidth = 0;
  clientHeight = 0;
  drawingContext2d: FakeContext | null = null;
  #focusCount = 0;

  readonly classList = {
    add: (...names: string[]): void => {
      const current = this.#classNames();
      for (const name of names) {
        if (!current.includes(name)) {
          current.push(name);
        }
      }
      this.className = current.join(' ');
    },
    remove: (...names: string[]): void => {
      this.className = this.#classNames()
        .filter((name) => !names.includes(name))
        .join(' ');
    },
    contains: (name: string): boolean => this.#classNames().includes(name),
    toggle: (name: string, force?: boolean): boolean => {
      const has = this.#classNames().includes(name);
      const wanted = force ?? !has;
      if (wanted) {
        this.classList.add(name);
      } else {
        this.classList.remove(name);
      }
      return wanted;
    },
  };

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
  }

  #classNames(): string[] {
    return this.className.split(/\s+/).filter((name) => name !== '');
  }

  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  set id(value: string) {
    this.setAttribute('id', value);
  }

  get hidden(): boolean {
    return this.hasAttribute('hidden');
  }

  set hidden(value: boolean) {
    if (value) {
      this.setAttribute('hidden', '');
    } else {
      this.removeAttribute('hidden');
    }
  }

  get isConnected(): boolean {
    return this.parentElement !== null;
  }

  get focusCount(): number {
    return this.#focusCount;
  }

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

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  remove(): void {
    const parent = this.parentElement;
    if (parent !== null) {
      const index = parent.children.indexOf(this);
      if (index >= 0) {
        parent.children.splice(index, 1);
      }
    }
    this.parentElement = null;
  }

  addEventListener(type: string, listener: Listener): void {
    const existing = this.#listeners.get(type) ?? [];
    existing.push(listener);
    this.#listeners.set(type, existing);
  }

  removeEventListener(type: string, listener: Listener): void {
    const existing = this.#listeners.get(type);
    if (existing === undefined) {
      return;
    }
    this.#listeners.set(
      type,
      existing.filter((candidate) => candidate !== listener),
    );
  }

  dispatchEvent(event: FakeEvent): void {
    for (const listener of [...(this.#listeners.get(event.type) ?? [])]) {
      listener(event);
    }
  }

  click(): void {
    this.dispatchEvent(new FakeEvent('click'));
  }

  focus(): void {
    this.#focusCount += 1;
    this.ownerDocument.activeElement = this;
  }

  getContext(kind: string): FakeContext | null {
    if (this.tagName !== 'CANVAS' || kind !== '2d') {
      return null;
    }
    this.drawingContext2d ??= new FakeContext();
    return this.drawingContext2d;
  }
}

class FakeDocument {
  readonly body = new FakeElement('body', this);
  readonly documentElement = new FakeElement('html', this);
  activeElement: FakeElement | null = null;

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

class FakeWindow {
  innerWidth = 390;
  innerHeight = 844;
  devicePixelRatio = 1;
  reducedMotion = false;
  readonly canceled: number[] = [];
  readonly #frames = new Map<number, (time: number) => void>();
  readonly #resizeListeners = new Set<() => void>();
  #nextFrame = 1;

  readonly requestAnimationFrame = (callback: (time: number) => void): number => {
    const handle = this.#nextFrame;
    this.#nextFrame += 1;
    this.#frames.set(handle, callback);
    return handle;
  };

  readonly cancelAnimationFrame = (handle: number): void => {
    this.canceled.push(handle);
    this.#frames.delete(handle);
  };

  readonly addEventListener = (type: string, listener: unknown): void => {
    if (type === 'resize' && typeof listener === 'function') {
      this.#resizeListeners.add(listener as () => void);
    }
  };

  readonly removeEventListener = (type: string, listener: unknown): void => {
    if (type === 'resize' && typeof listener === 'function') {
      this.#resizeListeners.delete(listener as () => void);
    }
  };

  get pendingFrames(): number {
    return this.#frames.size;
  }

  get resizeListenerCount(): number {
    return this.#resizeListeners.size;
  }

  matchMedia(query: string): { readonly matches: boolean } {
    return {
      matches: query.includes('prefers-reduced-motion') && this.reducedMotion,
    };
  }

  stepFrame(time: number): void {
    const callbacks = [...this.#frames.values()];
    this.#frames.clear();
    for (const callback of callbacks) {
      callback(time);
    }
  }

  runFrames(from: number, to: number, step: number): void {
    for (let time = from; time <= to; time += step) {
      this.stepFrame(time);
    }
  }

  resize(width: number, height: number): void {
    this.innerWidth = width;
    this.innerHeight = height;
    for (const listener of [...this.#resizeListeners]) {
      listener();
    }
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

interface SetupOptions {
  readonly reducedMotion?: boolean;
  readonly random?: () => number;
}

function setup(options: SetupOptions = {}) {
  const doc = new FakeDocument();
  const win = new FakeWindow();
  if (options.reducedMotion !== undefined) {
    win.reducedMotion = options.reducedMotion;
  }
  const calls = { again: 0, review: 0 };
  const screen = new WinScreen({
    document: doc as unknown as Document,
    window: win as unknown as Window,
    onPlayAgain: () => {
      calls.again += 1;
    },
    onReview: () => {
      calls.review += 1;
    },
    ...(options.random === undefined ? {} : { random: options.random }),
  });
  return { doc, win, calls, screen };
}

function rootOf(screen: WinScreen): FakeElement {
  return screen.element as unknown as FakeElement;
}

function findAll(root: FakeElement, predicate: (element: FakeElement) => boolean): FakeElement[] {
  const matches: FakeElement[] = [];
  const walk = (element: FakeElement): void => {
    if (predicate(element)) {
      matches.push(element);
    }
    for (const child of element.children) {
      walk(child);
    }
  };
  walk(root);
  return matches;
}

function byClass(root: FakeElement, className: string): FakeElement {
  const found = findAll(root, (element) => element.classList.contains(className))[0];
  if (found === undefined) {
    throw new Error(`no element with class ${className}`);
  }
  return found;
}

function byAction(root: FakeElement, action: 'again' | 'review'): FakeElement {
  const found = findAll(root, (element) => element.getAttribute('data-win-action') === action)[0];
  if (found === undefined) {
    throw new Error(`no button with data-win-action=${action}`);
  }
  return found;
}

function sampleContent(overrides: Partial<WinScreenContent> = {}): WinScreenContent {
  return {
    outcome: 'win',
    kicker: 'Checkmate',
    title: 'You win by checkmate',
    reason: 'You checkmated Mock (deterministic).',
    attribution: 'Opponent: Mock (deterministic) - the free deterministic demo, not a real model.',
    ...overrides,
  };
}

const MOCK: GameOverAttribution = {
  providerId: 'mock',
  label: 'Mock (deterministic)',
  shortName: 'Mock',
};

const JEV: GameOverAttribution = {
  providerId: 'jev',
  label: 'Jev (TypeSafe)',
  shortName: 'Jev',
};

function status(
  result: GameStatus['result'],
  kind: NonNullable<GameStatus['termination']>['kind'],
  winner?: 'white' | 'black',
): GameStatus {
  return {
    over: true,
    ...(result === undefined ? {} : { result }),
    termination: {
      kind,
      automatic: kind !== 'resignation',
      ...(winner === undefined ? {} : { winner }),
    },
  };
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe('WinScreen DOM', () => {
  it('builds the frozen dialog structure and appends it to the body', () => {
    const { doc, screen } = setup();
    const root = rootOf(screen);

    expect(root.parentElement).toBe(doc.body);
    expect(root.id).toBe('win-screen');
    expect(root.classList.contains('win-screen')).toBe(true);
    expect(root.hidden).toBe(true);
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(root.getAttribute('aria-labelledby')).toBe('win-title');
    expect(root.getAttribute('aria-describedby')).toBe('win-reason');

    expect(root.children).toHaveLength(2);
    const canvas = root.children[0];
    const card = root.children[1];
    expect(canvas?.tagName).toBe('CANVAS');
    expect(canvas?.className).toBe('win-screen__canvas');
    expect(canvas?.getAttribute('aria-hidden')).toBe('true');
    expect(card?.className).toBe('win-screen__card');

    const kicker = byClass(root, 'win-screen__kicker');
    expect(kicker.tagName).toBe('P');
    const title = byClass(root, 'win-screen__title');
    expect(title.tagName).toBe('H2');
    expect(title.id).toBe('win-title');
    const reason = byClass(root, 'win-screen__reason');
    expect(reason.tagName).toBe('P');
    expect(reason.id).toBe('win-reason');
    const attribution = byClass(root, 'win-screen__attribution');
    expect(attribution.tagName).toBe('P');

    const actions = byClass(root, 'win-screen__actions');
    const again = byAction(root, 'again');
    const review = byAction(root, 'review');
    expect(actions.children).toEqual([again, review]);
    expect(again.tagName).toBe('BUTTON');
    expect(again.type).toBe('button');
    expect(again.className).toBe('button button--primary');
    expect(again.textContent).toBe('Play again');
    expect(review.tagName).toBe('BUTTON');
    expect(review.type).toBe('button');
    expect(review.className).toBe('button');
    expect(review.textContent).toBe('Review board');
  });
});

describe('WinScreen behaviour', () => {
  it('shows the result, applies the outcome class and focuses the primary action', () => {
    const { doc, screen } = setup();
    const root = rootOf(screen);
    const previous = doc.createElement('button');
    doc.body.append(previous);
    previous.focus();

    screen.show(sampleContent({ outcome: 'win' }));

    expect(screen.visible).toBe(true);
    expect(root.hidden).toBe(false);
    expect(root.classList.contains('win-screen--win')).toBe(true);
    expect(root.classList.contains('win-screen--loss')).toBe(false);
    expect(root.classList.contains('win-screen--draw')).toBe(false);
    expect(byClass(root, 'win-screen__kicker').textContent).toBe('Checkmate');
    expect(byClass(root, 'win-screen__title').textContent).toBe('You win by checkmate');
    expect(byClass(root, 'win-screen__reason').textContent).toBe(
      'You checkmated Mock (deterministic).',
    );
    expect(byClass(root, 'win-screen__attribution').textContent).toContain('Mock (deterministic)');
    expect(doc.activeElement).toBe(byAction(root, 'again'));
    expect(byAction(root, 'again').focusCount).toBe(1);
  });

  it('uses the loss and draw outcome classes', () => {
    const { screen } = setup();
    const root = rootOf(screen);

    screen.show(sampleContent({ outcome: 'loss' }));
    expect(root.classList.contains('win-screen--loss')).toBe(true);
    expect(root.classList.contains('win-screen--win')).toBe(false);

    screen.show(sampleContent({ outcome: 'draw' }));
    expect(root.classList.contains('win-screen--draw')).toBe(true);
    expect(root.classList.contains('win-screen--loss')).toBe(false);
  });

  it('does not restart particles or steal focus again when shown while open', () => {
    const { doc, win, screen } = setup({ random: () => 0.5 });
    const root = rootOf(screen);
    const previous = doc.createElement('button');
    doc.body.append(previous);
    previous.focus();

    screen.show(sampleContent({ outcome: 'win' }));
    expect(win.pendingFrames).toBe(1);
    expect(byAction(root, 'again').focusCount).toBe(1);

    previous.focus();
    screen.show(sampleContent({ outcome: 'draw', title: 'Draw by stalemate' }));

    expect(screen.visible).toBe(true);
    expect(win.pendingFrames).toBe(1);
    expect(doc.activeElement).toBe(previous);
    expect(byClass(root, 'win-screen__title').textContent).toBe('Draw by stalemate');
  });

  it('"Play again" hides, restores focus and calls the callback', () => {
    const { doc, win, calls, screen } = setup({ random: () => 0.5 });
    const root = rootOf(screen);
    const previous = doc.createElement('button');
    doc.body.append(previous);
    previous.focus();

    screen.show(sampleContent());
    byAction(root, 'again').click();

    expect(screen.visible).toBe(false);
    expect(root.hidden).toBe(true);
    expect(calls).toEqual({ again: 1, review: 0 });
    expect(doc.activeElement).toBe(previous);
    expect(win.pendingFrames).toBe(0);
  });

  it('"Review board" hides, restores focus and calls the review callback', () => {
    const { doc, calls, screen } = setup({ reducedMotion: true });
    const root = rootOf(screen);
    const previous = doc.createElement('button');
    doc.body.append(previous);
    previous.focus();

    screen.show(sampleContent());
    byAction(root, 'review').click();

    expect(screen.visible).toBe(false);
    expect(root.hidden).toBe(true);
    expect(calls).toEqual({ again: 0, review: 1 });
    expect(doc.activeElement).toBe(previous);
  });

  it('Escape hides and returns to the board, while other keys do nothing', () => {
    const { calls, screen } = setup({ reducedMotion: true });
    const root = rootOf(screen);
    screen.show(sampleContent());

    const ignored = new FakeEvent('keydown', { key: 'Enter' });
    root.dispatchEvent(ignored);
    expect(screen.visible).toBe(true);
    expect(ignored.defaultPrevented).toBe(false);

    const escape = new FakeEvent('keydown', { key: 'Escape' });
    root.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.visible).toBe(false);
    expect(calls.review).toBe(1);
  });

  it('marks the page behind the dialog inert while it is open', () => {
    const { doc, screen } = setup({ reducedMotion: true });
    const app = doc.createElement('div');
    app.id = 'app';
    doc.body.append(app);

    screen.show(sampleContent());
    expect(app.hasAttribute('inert')).toBe(true);
    expect(rootOf(screen).hasAttribute('inert')).toBe(false);

    screen.hide();
    expect(app.hasAttribute('inert')).toBe(false);
  });

  it('keeps Tab and Shift+Tab focus cycling inside the dialog', () => {
    const { doc, screen } = setup({ reducedMotion: true });
    const root = rootOf(screen);
    const again = byAction(root, 'again');
    const review = byAction(root, 'review');

    screen.show(sampleContent());
    expect(doc.activeElement).toBe(again);

    const forward = new FakeEvent('keydown', { key: 'Tab' });
    root.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(false);
    review.focus();

    const wrapForward = new FakeEvent('keydown', { key: 'Tab' });
    root.dispatchEvent(wrapForward);
    expect(wrapForward.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(again);

    const wrapBack = new FakeEvent('keydown', { key: 'Tab', shiftKey: true });
    root.dispatchEvent(wrapBack);
    expect(wrapBack.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(review);
  });

  it('hides without throwing when never shown, and can be destroyed', () => {
    const { doc, screen } = setup();
    const root = rootOf(screen);

    expect(() => {
      screen.hide();
    }).not.toThrow();
    expect(root.parentElement).toBe(doc.body);

    screen.show(sampleContent());
    screen.destroy();
    expect(root.parentElement).toBeNull();
    expect(screen.visible).toBe(false);
  });
});

describe('WinScreen particles', () => {
  it('animates a win on the canvas and stops on its own after a few seconds', () => {
    const { win, screen } = setup({ random: () => 0.5 });
    const root = rootOf(screen);
    const canvas = root.children[0];
    if (canvas === undefined) {
      throw new Error('missing canvas');
    }

    screen.show(sampleContent({ outcome: 'win' }));

    expect(win.pendingFrames).toBe(1);
    expect(canvas.width).toBe(390);
    expect(canvas.height).toBe(844);
    expect(win.resizeListenerCount).toBe(1);

    win.runFrames(0, 6000, 16);

    const context = canvas.drawingContext2d;
    expect(context).not.toBeNull();
    expect(context?.fillRects ?? 0).toBeGreaterThan(0);
    expect(context?.texts ?? 0).toBeGreaterThan(0);
    expect(context?.arcs ?? 0).toBeGreaterThan(0);
    expect(win.pendingFrames).toBe(0);
    expect(screen.visible).toBe(true);
  });

  it('skips all particles and the animation loop when reduced motion is requested', () => {
    const { win, screen } = setup({ reducedMotion: true, random: () => 0.5 });
    const root = rootOf(screen);
    const canvas = root.children[0];
    if (canvas === undefined) {
      throw new Error('missing canvas');
    }

    screen.show(sampleContent({ outcome: 'win' }));

    expect(screen.reducedMotion).toBe(true);
    expect(win.pendingFrames).toBe(0);
    expect(canvas.drawingContext2d?.fillRects ?? 0).toBe(0);
    expect(canvas.drawingContext2d?.texts ?? 0).toBe(0);
    expect(canvas.drawingContext2d?.arcs ?? 0).toBe(0);
    expect(screen.visible).toBe(true);
  });

  it('schedules no burst for a loss and a small one for a draw', () => {
    const loss = setup({ random: () => 0.5 });
    loss.screen.show(sampleContent({ outcome: 'loss' }));
    expect(loss.win.pendingFrames).toBe(0);
    expect(loss.screen.visible).toBe(true);

    const draw = setup({ random: () => 0.5 });
    draw.screen.show(sampleContent({ outcome: 'draw' }));
    expect(draw.win.pendingFrames).toBe(1);
    draw.win.runFrames(0, 4000, 16);
    expect(draw.win.pendingFrames).toBe(0);
  });

  it('resizes the canvas with the viewport while visible and stops listening when hidden', () => {
    const { doc, win, screen } = setup({ random: () => 0.5 });
    const root = rootOf(screen);
    const canvas = root.children[0];
    if (canvas === undefined) {
      throw new Error('missing canvas');
    }
    const previous = doc.createElement('button');
    doc.body.append(previous);
    previous.focus();

    screen.show(sampleContent({ outcome: 'win' }));
    win.devicePixelRatio = 2;
    win.resize(800, 600);
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);

    screen.hide();
    expect(win.resizeListenerCount).toBe(0);
    win.resize(1200, 900);
    expect(canvas.width).toBe(1600);
  });
});

describe('describeGameOver', () => {
  it("classifies results from the human player's point of view", () => {
    expect(winOutcomeFor({ result: 'white' }, 'white')).toBe('win');
    expect(winOutcomeFor({ result: 'black' }, 'white')).toBe('loss');
    expect(winOutcomeFor({ result: 'draw' }, 'black')).toBe('draw');
    expect(winOutcomeFor({}, 'white')).toBe('draw');
  });

  it('names the real provider and never calls the mock Jev', () => {
    const win = describeGameOver(status('white', 'checkmate', 'white'), 'white', MOCK);
    expect(win.outcome).toBe('win');
    expect(win.kicker).toBe('Checkmate');
    expect(win.title).toBe('You win by checkmate');
    expect(win.reason).toBe('You checkmated Mock (deterministic).');
    expect(win.attribution).toContain('Mock (deterministic)');
    expect(win.attribution).toContain('not a real model');
    expect(JSON.stringify(win)).not.toContain('Jev');

    const loss = describeGameOver(status('black', 'checkmate', 'black'), 'white', MOCK);
    expect(loss.outcome).toBe('loss');
    expect(loss.title).toBe('Mock wins by checkmate');
    expect(loss.reason).toBe('Mock (deterministic) checkmated you.');
    expect(JSON.stringify(loss)).not.toContain('Jev');

    const real = describeGameOver(status('black', 'checkmate', 'black'), 'white', JEV);
    expect(real.title).toBe('Jev wins by checkmate');
    expect(real.reason).toBe('Jev (TypeSafe) checkmated you.');
    expect(real.attribution).toBe('Opponent: Jev (TypeSafe).');
  });

  it('describes resignation, timeout, abandonment, move limit and budget exhaustion', () => {
    const resigned = describeGameOver(status('black', 'resignation', 'black'), 'white', JEV);
    expect(resigned.outcome).toBe('loss');
    expect(resigned.kicker).toBe('Resignation');
    expect(resigned.title).toBe('You resigned');
    expect(resigned.reason).toBe('You resigned, so Jev (TypeSafe) wins.');

    const opponentResigned = describeGameOver(
      status('white', 'resignation', 'white'),
      'white',
      MOCK,
    );
    expect(opponentResigned.outcome).toBe('win');
    expect(opponentResigned.reason).toBe('Mock (deterministic) resigned, so you win.');

    const timeoutLoss = describeGameOver(status('black', 'timeout', 'black'), 'white', JEV);
    expect(timeoutLoss.kicker).toBe('Time');
    expect(timeoutLoss.title).toBe('Jev wins on time');
    expect(timeoutLoss.reason).toBe('You ran out of time.');

    const timeoutWin = describeGameOver(status('white', 'timeout', 'white'), 'white', MOCK);
    expect(timeoutWin.title).toBe('You win on time');
    expect(timeoutWin.reason).toContain('Mock (deterministic) ran out of time');

    const timeoutDraw = describeGameOver(status('draw', 'timeout'), 'white', JEV);
    expect(timeoutDraw.outcome).toBe('draw');
    expect(timeoutDraw.title).toBe('Draw on time');

    const abandonedWin = describeGameOver(status('white', 'abandoned', 'white'), 'white', JEV);
    expect(abandonedWin.title).toBe('You win');
    const abandonedLoss = describeGameOver(status('black', 'abandoned', 'black'), 'white', JEV);
    expect(abandonedLoss.title).toBe('Game abandoned');
    const abandonedDraw = describeGameOver(status('draw', 'abandoned'), 'white', JEV);
    expect(abandonedDraw.title).toBe('Draw');

    const limitWin = describeGameOver(status('white', 'move-limit', 'white'), 'white', JEV);
    expect(limitWin.title).toBe('You win at the move limit');
    const limitLoss = describeGameOver(status('black', 'move-limit', 'black'), 'white', MOCK);
    expect(limitLoss.title).toBe('Mock wins at the move limit');
    const limitDraw = describeGameOver(status('draw', 'move-limit'), 'white', JEV);
    expect(limitDraw.title).toBe('Draw at the move limit');

    const budgetWin = describeGameOver(status('white', 'budget-exhausted', 'white'), 'white', JEV);
    expect(budgetWin.title).toBe('You win');
    const budgetLoss = describeGameOver(status('black', 'budget-exhausted', 'black'), 'white', JEV);
    expect(budgetLoss.title).toBe('Game over');
    const budgetDraw = describeGameOver(status('draw', 'budget-exhausted'), 'white', JEV);
    expect(budgetDraw.title).toBe('Draw');
  });

  it('describes every draw termination in human words and uses the default for an unknown one', () => {
    const cases: readonly [NonNullable<GameStatus['termination']>['kind'], string, string][] = [
      ['stalemate', 'Draw by stalemate', 'Stalemate'],
      ['insufficient-material', 'Draw by insufficient material', 'Insufficient material'],
      ['threefold-repetition', 'Draw by repetition', 'Repetition'],
      ['fivefold-repetition', 'Draw by repetition', 'Repetition'],
      ['fifty-move-rule', 'Draw by the fifty-move rule', 'Fifty-move rule'],
      ['seventy-five-move-rule', 'Draw by the seventy-five-move rule', 'Seventy-five-move rule'],
    ];
    for (const [kind, title, kicker] of cases) {
      const content = describeGameOver(status('draw', kind), 'white', MOCK);
      expect(content.outcome).toBe('draw');
      expect(content.title).toBe(title);
      expect(content.kicker).toBe(kicker);
      expect(content.reason.length).toBeGreaterThan(0);
    }

    const unknown = describeGameOver({ over: true, result: 'draw' }, 'white', JEV);
    expect(unknown.title).toBe('Draw');
    expect(unknown.kicker).toBe('Game over');
    const fallbackWin = describeGameOver({ over: true, result: 'white' }, 'white', JEV);
    expect(fallbackWin.title).toBe('You win');
    const fallbackLoss = describeGameOver({ over: true, result: 'black' }, 'white', JEV);
    expect(fallbackLoss.title).toBe('Jev wins');
  });
});
