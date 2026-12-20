/**
 * The DOM side panels.
 *
 * The panels are the accessible half of the interface: everything the board
 * shows is also available here as text, and everything that happens is
 * announced. The rules pinned here are that every control does something,
 * that the resignation asks first, and that the panels never name a
 * provider the deployment is not actually playing against.
 */

import type { PlayedMove } from '@jevs-gambit/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initialState, type AppState } from '../state/store.js';
import { attributionFor, type Attribution } from './attribution.js';
import { collectPanels, Panels, type PanelCallbacks, type PanelElements } from './panels.js';
import {
  FakeEvent,
  installFakeDom,
  type FakeDom,
  type FakeElement,
} from './timeline/testing/fake-dom.js';

/** The identifiers the panels drive. */
const ELEMENT_IDS = [
  'status-line',
  'status-detail',
  'opponent-note',
  'check-note',
  'claimable-note',
  'history-list',
  'error-box',
  'error-text',
  'retry-button',
  'game-over',
  'game-over-text',
  'new-game-button',
  'resign-button',
  'resign-confirm',
  'resign-confirm-button',
  'resign-cancel-button',
  'pgn-button',
  'change-opponent-button',
] as const;

/** The identifiers, as a union the tests can index with. */
type ElementId = (typeof ELEMENT_IDS)[number];

/** The attribution of the mock provider. */
const ATTRIBUTION: Attribution = attributionFor(
  [{ id: 'mock', label: 'Mock (deterministic)' }],
  'mock',
);

/** The attribution of Jev. */
const JEV: Attribution = attributionFor([{ id: 'jev', label: 'Jev (TypeSafe)' }], 'jev');

const HISTORY: readonly PlayedMove[] = [
  { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
  { id: 'e7e5', san: 'e5', from: 'e7', to: 'e5' },
  { id: 'g1f3', san: 'Nf3', from: 'g1', to: 'f3' },
];

let dom: FakeDom;
/** The fake elements, by identifier. */
let fake: Record<ElementId, FakeElement>;
/** The same elements, as the panels see them. */
let elements: PanelElements;
let callbacks: PanelCallbacks;

/** Builds the markup the panels expect. */
function buildMarkup(): void {
  const body = dom.document.body;
  const built = {} as Record<ElementId, FakeElement>;
  for (const id of ELEMENT_IDS) {
    const tag = id.endsWith('-button') ? 'button' : id === 'history-list' ? 'ol' : 'div';
    const element = dom.document.createElement(tag);
    element.id = id;
    body.append(element);
    built[id] = element;
  }
  fake = built;
}

/** The state, with the given overrides. */
function state(overrides: Partial<AppState> = {}): AppState {
  return { ...initialState(), ...overrides };
}

/** Renders the panels from a state, with the mock provider playing. */
function render(panels: Panels, overrides: Partial<AppState> = {}): void {
  panels.render(state(overrides), ATTRIBUTION);
}

/** Clicks an element. */
function click(id: ElementId): void {
  const element = fake[id];
  element.dispatchEvent(new FakeEvent({ type: 'click', target: element }));
}

beforeEach(() => {
  dom = installFakeDom();
  buildMarkup();
  elements = collectPanels(dom.document as unknown as Document);
  callbacks = {
    onNewGame: vi.fn(),
    onRetry: vi.fn(),
    onResign: vi.fn(),
    onConfirmResign: vi.fn(),
    onCancelResign: vi.fn(),
    onDownloadPgn: vi.fn(),
    onChangeOpponent: vi.fn(),
  };
});

afterEach(() => {
  dom.restore();
});

describe('collectPanels', () => {
  it('finds every element the panels drive', () => {
    expect(fake['status-line'].getAttribute('id')).toBe('status-line');
    expect(fake['pgn-button'].getAttribute('id')).toBe('pgn-button');
  });

  it('refuses to build when the page is missing an element', () => {
    for (const child of [...dom.document.body.children]) {
      child.remove();
    }

    expect(() => collectPanels(dom.document as unknown as Document)).toThrow(
      /missing the element #status-line/,
    );
  });
});

describe('every control does something', () => {
  it('asks to resign, and resigns only after the player confirms', () => {
    const panels = new Panels(elements, callbacks);
    render(panels, { phase: 'playing' });

    click('resign-button');

    expect(callbacks.onResign).toHaveBeenCalledTimes(1);
    expect(callbacks.onConfirmResign).not.toHaveBeenCalled();
  });

  it('confirms the resignation when the player confirms it', () => {
    new Panels(elements, callbacks);

    click('resign-confirm-button');

    expect(callbacks.onConfirmResign).toHaveBeenCalledTimes(1);
  });

  it('keeps playing when the player cancels the resignation', () => {
    new Panels(elements, callbacks);

    click('resign-cancel-button');

    expect(callbacks.onCancelResign).toHaveBeenCalledTimes(1);
  });

  it('starts a new game', () => {
    new Panels(elements, callbacks);

    click('new-game-button');

    expect(callbacks.onNewGame).toHaveBeenCalledTimes(1);
  });

  it('retries the failed request', () => {
    new Panels(elements, callbacks);

    click('retry-button');

    expect(callbacks.onRetry).toHaveBeenCalledTimes(1);
  });

  it('downloads the game', () => {
    new Panels(elements, callbacks);

    click('pgn-button');

    expect(callbacks.onDownloadPgn).toHaveBeenCalledTimes(1);
  });

  it('goes back to the landing screen', () => {
    new Panels(elements, callbacks);

    click('change-opponent-button');

    expect(callbacks.onChangeOpponent).toHaveBeenCalledTimes(1);
  });
});

describe('the status line', () => {
  it('names the provider that is playing', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { turn: 'black', humanColor: 'white' });

    expect(fake['status-line'].textContent).toBe('Mock to move - Black to play');
  });

  it('says that the provider is thinking', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { thinking: true });

    expect(fake['status-line'].textContent).toContain('Mock is thinking');
  });

  it('names the opponent and who is paying', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { playMode: 'sponsored' });

    expect(fake['opponent-note'].textContent).toContain('Mock (deterministic)');
    expect(fake['opponent-note'].textContent).toContain('costs nothing');
  });

  it('shows the active style when Jev is playing', () => {
    const panels = new Panels(elements, callbacks);

    panels.render(state({ playMode: 'sponsored', style: 'aggressive' }), JEV);

    expect(fake['opponent-note'].textContent).toContain('Jev (TypeSafe)');
    expect(fake['opponent-note'].textContent).toContain(
      "Jev's style: Aggressive - hunts checks, captures and attacks.",
    );
  });

  it('does not give the mock a style', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { playMode: 'sponsored', style: 'defensive' });

    expect(fake['opponent-note'].textContent).toContain('Mock (deterministic)');
    expect(fake['opponent-note'].textContent).not.toContain('style');
    expect(fake['opponent-note'].textContent).not.toContain('Defensive');
  });

  it('hides the check note when nobody is in check', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { inCheck: false });

    expect(fake['check-note'].hidden).toBe(true);
    expect(fake['check-note'].textContent).toBe('');
  });

  it('shows the check note when the side to move is in check', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { inCheck: true, turn: 'white' });

    expect(fake['check-note'].hidden).toBe(false);
    expect(fake['check-note'].textContent).toBe('White is in check.');
  });

  it('hides the claimable note when no draw can be claimed', () => {
    const panels = new Panels(elements, callbacks);

    render(panels);

    expect(fake['claimable-note'].hidden).toBe(true);
  });

  it('shows the claimable note when a draw can be claimed', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, {
      status: {
        over: false,
        claimable: { threefoldRepetition: true, fiftyMoveRule: false },
      },
    });

    expect(fake['claimable-note'].hidden).toBe(false);
    expect(fake['claimable-note'].textContent).toContain('threefold repetition');
  });
});

describe('the move history', () => {
  it('says that there are no moves yet', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { history: [] });

    expect(fake['history-list'].children).toHaveLength(1);
    expect(fake['history-list'].textContent).toContain('No moves yet.');
  });

  it('lists the moves in full-move rows', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { history: HISTORY });

    const rows = fake['history-list'].children;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toBe('1.e4e5');
    expect(rows[1]?.textContent).toBe('2.Nf3');
  });

  it('leaves the reply out when the game stopped after White', () => {
    const panels = new Panels(elements, callbacks);
    const firstMove = HISTORY[0];
    expect(firstMove).toBeDefined();

    render(panels, { history: firstMove === undefined ? [] : [firstMove] });

    expect(fake['history-list'].children).toHaveLength(1);
    expect(fake['history-list'].textContent).toContain('1.');
  });
});

describe('the error box', () => {
  it('is hidden when there is no error', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { error: null });

    expect(fake['error-box'].hidden).toBe(true);
    expect(fake['error-text'].textContent).toBe('');
  });

  it('shows the error when there is one', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { error: 'The server said no.' });

    expect(fake['error-box'].hidden).toBe(false);
    expect(fake['error-text'].textContent).toBe('The server said no.');
  });
});

describe('the end of the game', () => {
  it('is hidden while the game is on', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { status: { over: false } });

    expect(fake['game-over'].hidden).toBe(true);
  });

  it('names the outcome and who played it', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, {
      status: {
        over: true,
        result: 'black',
        termination: { kind: 'resignation', automatic: false, winner: 'black' },
        claimable: { threefoldRepetition: false, fiftyMoveRule: false },
      },
    });

    expect(fake['game-over'].hidden).toBe(false);
    expect(fake['game-over-text'].textContent).toContain('Black wins by resignation');
    expect(fake['game-over-text'].textContent).toContain('Mock (deterministic) played this game.');
  });
});

describe('the actions', () => {
  it('are offered while the game is being played', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { phase: 'playing' });

    expect(fake['resign-button'].disabled).toBe(false);
    expect(fake['resign-button'].hidden).toBe(false);
    expect(fake['new-game-button'].disabled).toBe(false);
    expect(fake['pgn-button'].disabled).toBe(false);
    expect(fake['change-opponent-button'].disabled).toBe(false);
  });

  it('are hidden while the player is on the landing screen', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { phase: 'landing' });

    expect(fake['resign-button'].hidden).toBe(true);
    expect(fake['resign-button'].disabled).toBe(true);
  });

  it('are disabled while a request is in flight', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, { phase: 'playing', pending: true });

    expect(fake['new-game-button'].disabled).toBe(true);
    expect(fake['pgn-button'].disabled).toBe(true);
    expect(fake['change-opponent-button'].disabled).toBe(true);
  });

  it('cannot be resigned once the game is over', () => {
    const panels = new Panels(elements, callbacks);

    render(panels, {
      phase: 'over',
      status: {
        over: true,
        result: 'draw',
        termination: { kind: 'stalemate', automatic: true },
        claimable: { threefoldRepetition: false, fiftyMoveRule: false },
      },
    });

    expect(fake['resign-button'].disabled).toBe(true);
  });
});

describe('the resignation confirmation', () => {
  it('is hidden by default', () => {
    const panels = new Panels(elements, callbacks);

    panels.setResignConfirmVisible(false);

    expect(fake['resign-confirm'].hidden).toBe(true);
  });

  it('is shown when the player asks to resign', () => {
    const panels = new Panels(elements, callbacks);

    panels.setResignConfirmVisible(true);

    expect(fake['resign-confirm'].hidden).toBe(false);
  });

  it('takes the focus when it is shown', () => {
    const panels = new Panels(elements, callbacks);

    panels.setResignConfirmVisible(true);

    expect(dom.document.activeElement).toBe(fake['resign-confirm-button']);
  });

  it('cancels on Escape', () => {
    const panels = new Panels(elements, callbacks);
    panels.setResignConfirmVisible(true);

    fake['resign-confirm'].dispatchEvent(
      new FakeEvent({ type: 'keydown', target: fake['resign-confirm'], key: 'Escape' }),
    );

    expect(callbacks.onCancelResign).toHaveBeenCalledTimes(1);
  });

  it('gives focus back to the resign button when it closes', () => {
    const panels = new Panels(elements, callbacks);
    panels.setResignConfirmVisible(true);

    panels.setResignConfirmVisible(false);

    expect(fake['resign-confirm'].hidden).toBe(true);
    expect(dom.document.activeElement).toBe(fake['resign-button']);
  });
});
