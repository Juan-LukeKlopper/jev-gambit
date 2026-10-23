/**
 * The alternate timeline panel.
 *
 * The panel is presentational, so everything here is about what a player
 * sees and can do: what is said, what can be reached with the keyboard, and
 * what the panel refuses to say.
 */

import type { Alternative } from '@jevs-gambit/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { copyFor, NO_RANKING_NOTE } from './copy.js';
import type { TimelineEntryView } from './model.js';
import {
  TimelinePanel,
  type TimelinePanelCallbacks,
  type TimelinePanelModel,
} from './timeline-panel.js';
import {
  FakeEvent,
  descendants,
  findAll,
  findAllByAttribute,
  findByAttribute,
  installFakeDom,
  type FakeElement,
} from './testing/fake-dom.js';

// ── Fixtures ───────────────────────────────────────────────────────────────

const MAINLINE: TimelineEntryView = {
  branchId: 'main',
  parentBranchId: null,
  label: 'Mainline',
  ply: 0,
  san: null,
  isMainline: true,
  active: false,
};

const BRANCH: TimelineEntryView = {
  branchId: 'branch-1',
  parentBranchId: 'main',
  label: 'Nf3',
  ply: 1,
  san: 'Nf3',
  isMainline: false,
  active: true,
};

const ALTERNATIVES: readonly Alternative[] = [
  { id: 'd2d4', san: 'd4', probability: 0.55 },
  { id: 'c2c4', san: 'c4', probability: 0.3 },
  { id: 'g1f3', san: 'Nf3', probability: 0.15 },
];

/** A model with sensible defaults. */
function model(overrides: Partial<TimelinePanelModel> = {}): TimelinePanelModel {
  return {
    entries: [MAINLINE, BRANCH],
    alternatives: ALTERNATIVES,
    hasProbabilities: true,
    busy: false,
    error: null,
    modelLabel: 'Jev',
    ...overrides,
  };
}

/** What the panel asked the application to do. */
interface Calls {
  readonly branched: string[];
  readonly selected: string[];
  readonly previews: (string | null)[];
  returnedToMainline: number;
}

/** A panel, its element and the calls it made. */
interface Harness {
  readonly root: FakeElement;
  readonly panel: TimelinePanel;
  readonly calls: Calls;
  readonly dom: ReturnType<typeof installFakeDom>;
}

const mounted: Harness[] = [];

afterEach(() => {
  for (const harness of mounted.splice(0)) {
    harness.panel.destroy();
    harness.dom.restore();
  }
});

/** Builds a panel in a fake DOM. */
function mount(options?: { readonly reducedMotion?: boolean }): Harness {
  const dom = installFakeDom(options);
  const root = dom.document.createElement('div');
  const calls: Calls = { branched: [], selected: [], previews: [], returnedToMainline: 0 };
  const callbacks: TimelinePanelCallbacks = {
    onSelectBranch: (branchId) => {
      calls.selected.push(branchId);
    },
    onReturnToMainline: () => {
      calls.returnedToMainline += 1;
    },
    onPreviewAlternative: (moveId) => {
      calls.previews.push(moveId);
    },
    onBranch: (moveId) => {
      calls.branched.push(moveId);
    },
  };
  const panel = new TimelinePanel(root as unknown as HTMLElement, callbacks);
  const harness: Harness = { root, panel, calls, dom };
  mounted.push(harness);
  return harness;
}

/** Every control the panel offers. */
function controls(root: FakeElement): FakeElement[] {
  return findAll(root, (element) => element.tagName === 'BUTTON');
}

/** The text of the whole panel. */
function panelText(root: FakeElement): string {
  return root.textContent;
}

// ── The move Jev played ────────────────────────────────────────────────────

describe('the move that was played', () => {
  it('names the move and the model that played it', () => {
    const harness = mount();
    harness.panel.render(
      model({
        decision: { provider: 'mock', model: 'mock-jev-1', san: 'e4', moveId: 'e2e4' },
      }),
    );

    const played = findByAttribute(harness.root, 'data-timeline', 'played');
    expect(played?.textContent).toBe('Jev played e4');
    const playedBy = findByAttribute(harness.root, 'data-timeline', 'played-by');
    expect(playedBy?.textContent).toBe('Model: mock-jev-1 (provider: mock)');
  });

  it('says so when the move is not available, rather than guessing', () => {
    const harness = mount();
    harness.panel.render(model());

    const played = findByAttribute(harness.root, 'data-timeline', 'played');
    expect(played?.textContent).toBe(copyFor('Jev').playedMoveUnknown);
  });

  it('never shows a confidence the model did not produce', () => {
    const harness = mount();
    harness.panel.render(
      model({
        decision: { provider: 'mock', model: 'mock-jev-1', san: 'e4', moveId: 'e2e4' },
        alternatives: [],
      }),
    );

    expect(panelText(harness.root)).not.toMatch(/confidence/i);
    expect(panelText(harness.root)).not.toMatch(/\d+%\s*(win|chance)/i);
  });

  it('shows no clock', () => {
    const harness = mount();
    harness.panel.render(model());
    expect(panelText(harness.root)).not.toMatch(/\b\d{1,2}:\d{2}\b/);
  });
});

// ── The alternatives ───────────────────────────────────────────────────────

describe('the alternatives', () => {
  it('lists them in the order the model preferred them', () => {
    const harness = mount();
    harness.panel.render(model());

    const items = findAll(
      harness.root,
      (element) => element.tagName === 'LI' && element.getAttribute('data-rank') !== null,
    );
    expect(items.map((item) => item.getAttribute('data-move-id'))).toEqual([
      'd2d4',
      'c2c4',
      'g1f3',
    ]);
    expect(items.map((item) => item.getAttribute('data-rank'))).toEqual(['1', '2', '3']);
  });

  it('shows the preference, and says what the preference is', () => {
    const harness = mount();
    harness.panel.render(model());

    const note = findByAttribute(harness.root, 'data-timeline', 'alternatives');
    const preferences = findAll(
      harness.root,
      (element) => element.getAttribute('data-timeline') === 'preference',
    );
    expect(preferences.map((preference) => preference.textContent)).toEqual([
      '55% preference',
      '30% preference',
      '15% preference',
    ]);
    expect(panelText(harness.root)).toContain(copyFor('Jev').preferenceNote);
    expect(copyFor('Jev').preferenceNote).toMatch(/preference/i);
    expect(copyFor('Jev').preferenceNote).not.toMatch(/\d+%/);
    expect(panelText(harness.root)).not.toMatch(/\d+%\s*(win|chance|probab)/i);
    expect(note).not.toBeNull();
  });

  it('exposes the order to assistive technology', () => {
    const harness = mount();
    harness.panel.render(model());

    const list = findByAttribute(harness.root, 'data-timeline', 'alternatives');
    expect(list?.tagName).toBe('OL');
    const items = findAll(
      harness.root,
      (element) => element.tagName === 'LI' && element.getAttribute('data-rank') !== null,
    );
    expect(items.map((item) => item.getAttribute('aria-posinset'))).toEqual(['1', '2', '3']);
    expect(items[0]?.getAttribute('aria-setsize')).toBe('3');
  });

  it('says plainly that the provider did not rank the alternatives', () => {
    const harness = mount();
    harness.panel.render(model({ hasProbabilities: false }));

    expect(panelText(harness.root)).toContain(NO_RANKING_NOTE);
    const preferences = findAll(
      harness.root,
      (element) => element.getAttribute('data-timeline') === 'preference',
    );
    for (const preference of preferences) {
      expect(preference.textContent).toBe('');
      expect(preference.hidden).toBe(true);
    }
    expect(panelText(harness.root)).not.toMatch(/\d+%/);
    expect(panelText(harness.root)).not.toContain('0%');
  });

  it('does not claim an order the provider did not give', () => {
    const harness = mount();
    harness.panel.render(model({ hasProbabilities: false }));

    const list = findByAttribute(harness.root, 'data-timeline', 'alternatives');
    expect(list?.tagName).toBe('UL');
    const items = findAll(
      harness.root,
      (element) => element.tagName === 'LI' && element.getAttribute('data-rank') !== null,
    );
    for (const item of items) {
      expect(item.getAttribute('aria-posinset')).toBeNull();
    }
  });

  it('says when there was no other move to consider', () => {
    const harness = mount();
    harness.panel.render(model({ alternatives: [] }));

    expect(panelText(harness.root)).toContain(copyFor('Jev').noAlternativesNote);
    const empty = findByAttribute(harness.root, 'data-timeline', 'alternatives-empty');
    expect(empty?.hidden).toBe(false);
  });

  it('only offers the moves the model was offered', () => {
    const harness = mount();
    harness.panel.render(model());

    const moves = findAllByAttribute(harness.root, 'data-move-id', 'd2d4');
    expect(moves.length).toBeGreaterThan(0);
    const offered = new Set(ALTERNATIVES.map((alternative) => alternative.id));
    for (const element of findAll(
      harness.root,
      (candidate) => candidate.getAttribute('data-move-id') !== null,
    )) {
      expect(offered.has(element.getAttribute('data-move-id') ?? '')).toBe(true);
    }
  });
});

// ── Who the panel says played ──────────────────────────────────────────────

describe('who the panel says played', () => {
  /** The decision the mock provider would have returned. */
  const MOCK_DECISION = {
    provider: 'mock',
    model: 'mock-deterministic',
    san: 'e4',
    moveId: 'e2e4',
  };

  it('never says Jev when the model that played was not Jev', () => {
    const harness = mount();
    harness.panel.render(model({ modelLabel: 'Mock (deterministic)', decision: MOCK_DECISION }));

    const text = panelText(harness.root);
    expect(text).not.toMatch(/\bJev\b/);
    expect(text).toContain('Mock (deterministic)');
  });

  it('says Jev when Jev is the model that played', () => {
    const harness = mount();
    harness.panel.render(
      model({
        modelLabel: 'Jev',
        decision: { provider: 'jev', model: 'jev-1.13-stable', san: 'e4', moveId: 'e2e4' },
      }),
    );

    const text = panelText(harness.root);
    expect(text).toContain('Jev played e4');
    expect(text).toContain('Preference between the moves Jev was offered');
    expect(text).toContain('Jev considered 3 other moves.');
  });

  it('names no provider at all when it does not know who played', () => {
    const harness = mount();
    harness.panel.render(model({ modelLabel: null, decision: null, alternatives: [] }));

    const text = panelText(harness.root);
    expect(text).not.toMatch(/\bJev\b/);
    expect(text).not.toMatch(/\bMock\b/);
    expect(text).not.toMatch(/\bprovider\b/i);
    expect(text).toContain('The move the model played is not shown here.');
    expect(text).toContain('Preference between the moves the model was offered');
    expect(text).toContain('The model considered no other move.');
  });

  it('says no provider when the label is blank', () => {
    const harness = mount();
    harness.panel.render(model({ modelLabel: '   ', decision: null }));

    const text = panelText(harness.root);
    expect(text).not.toMatch(/\bJev\b/);
    expect(text).toContain('the model');
  });

  it('is grammatical with a name that ends in a bracket', () => {
    const harness = mount();
    harness.panel.render(
      model({
        modelLabel: 'Mock (deterministic)',
        decision: MOCK_DECISION,
        alternatives: [],
      }),
    );

    const text = panelText(harness.root);
    expect(text).toContain('Mock (deterministic) played e4');
    expect(text).toContain('What Mock (deterministic) played');
    expect(text).toContain('Moves considered by Mock (deterministic)');
    expect(text).toContain(
      'Preference between the moves Mock (deterministic) was offered, not a chance of winning.',
    );
    expect(text).toContain('Mock (deterministic) considered no other move at this decision.');
    expect(text).not.toMatch(/\(\)'s|\)s /);
  });

  it('names the model in the headings and in the announcement', () => {
    const harness = mount();
    harness.panel.render(model({ modelLabel: 'Mock (deterministic)' }));

    const headings = findAll(harness.root, (element) => element.tagName === 'H3').map(
      (element) => element.textContent,
    );
    expect(headings).toContain('What Mock (deterministic) played');
    expect(headings).toContain('Moves considered by Mock (deterministic)');

    const live = findByAttribute(harness.root, 'data-timeline', 'live');
    expect(live?.textContent).toContain('Mock (deterministic) considered 3 other moves.');
  });
});

// ── The branches ───────────────────────────────────────────────────────────

describe('the branches', () => {
  it('marks the mainline as the mainline', () => {
    const harness = mount();
    harness.panel.render(model());

    const mainline = findAllByAttribute(harness.root, 'data-branch-id', 'main')[0];
    expect(mainline?.classList.contains('jev-timeline__branch--mainline')).toBe(true);
    const branch = findAllByAttribute(harness.root, 'data-branch-id', 'branch-1')[0];
    expect(branch?.classList.contains('jev-timeline__branch--mainline')).toBe(false);
    expect(panelText(harness.root)).toContain('Mainline');
    expect(panelText(harness.root)).toContain('the original line of play');
  });

  it('marks the active branch', () => {
    const harness = mount();
    harness.panel.render(model());

    const active = findAllByAttribute(harness.root, 'data-branch-id', 'branch-1');
    const activeButton = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-branch-id') === 'branch-1',
    );
    expect(activeButton[0]?.getAttribute('aria-current')).toBe('true');
    expect(active[0]?.classList.contains('is-active')).toBe(true);

    const mainlineButton = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-branch-id') === 'main',
    );
    expect(mainlineButton[0]?.hasAttribute('aria-current')).toBe(false);
  });

  it('offers a way back to the mainline only when a branch is showing', () => {
    const harness = mount();
    harness.panel.render(model());
    const returnButton = findByAttribute(harness.root, 'data-timeline', 'return-mainline');
    expect(returnButton?.hidden).toBe(false);

    harness.panel.render(
      model({
        entries: [
          { ...MAINLINE, active: true },
          { ...BRANCH, active: false },
        ],
      }),
    );
    expect(returnButton?.hidden).toBe(true);
  });

  it('describes each branch for the screen reader', () => {
    const harness = mount();
    harness.panel.render(model());

    const select = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'select-branch',
    )[1];
    const describedBy = select?.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    const description = findByAttribute(harness.root, 'id', describedBy ?? '');
    expect(description?.textContent).toBe('after Nf3');
  });

  it('announces the active branch and how many alternatives there are', () => {
    const harness = mount();
    harness.panel.render(model());

    const live = findByAttribute(harness.root, 'data-timeline', 'live');
    expect(live?.getAttribute('role')).toBe('status');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(live?.textContent).toContain('Nf3 is active');
    expect(live?.textContent).toContain('3 other moves');
  });

  it('selects a branch when the player asks for one', () => {
    const harness = mount();
    harness.panel.render(model());

    const mainline = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-branch-id') === 'main',
    )[0];
    mainline?.dispatchEvent(new FakeEvent({ type: 'click', target: mainline }));
    expect(harness.calls.selected).toEqual(['main']);
  });

  it('goes back to the mainline when the player asks', () => {
    const harness = mount();
    harness.panel.render(model());

    const returnButton = findByAttribute(harness.root, 'data-timeline', 'return-mainline');
    returnButton?.dispatchEvent(new FakeEvent({ type: 'click', target: returnButton }));
    expect(harness.calls.returnedToMainline).toBe(1);
  });
});

// ── Previewing ─────────────────────────────────────────────────────────────

describe('previewing an alternative', () => {
  it('previews on hover and clears on leaving', () => {
    const harness = mount();
    harness.panel.render(model());

    const row = findAllByAttribute(harness.root, 'data-move-id', 'c2c4')[0];
    row?.dispatchEvent(new FakeEvent({ type: 'mouseenter', target: row }));
    expect(harness.calls.previews).toEqual(['c2c4']);

    row?.dispatchEvent(new FakeEvent({ type: 'mouseleave', target: row }));
    expect(harness.calls.previews).toEqual(['c2c4', null]);
  });

  it('previews on focus and clears on leaving', () => {
    const harness = mount();
    harness.panel.render(model());

    const preview = findAll(
      harness.root,
      (element) => element.tagName === 'BUTTON' && element.getAttribute('data-move-id') === 'd2d4',
    )[0];
    preview?.focus();
    expect(harness.calls.previews).toEqual(['d2d4']);

    const other = findAll(
      harness.root,
      (element) => element.tagName === 'BUTTON' && element.getAttribute('data-move-id') === 'g1f3',
    )[0];
    other?.focus();
    expect(harness.calls.previews).toEqual(['d2d4', null, 'g1f3']);
  });

  it('says nothing about a move the model was never offered', () => {
    const harness = mount();
    harness.panel.render(model());

    const preview = findAll(
      harness.root,
      (element) => element.tagName === 'BUTTON' && element.getAttribute('data-move-id') === 'd2d4',
    )[0];
    preview?.focus();
    expect(harness.calls.previews).toEqual(['d2d4']);
    expect(panelText(harness.root)).not.toContain('a2a4');
  });
});

// ── Playing an alternative instead ─────────────────────────────────────────

describe('playing an alternative instead', () => {
  it('asks the application to branch on the move', () => {
    const harness = mount();
    harness.panel.render(model());

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    );
    expect(branch).toHaveLength(3);
    branch[1]?.dispatchEvent(new FakeEvent({ type: 'click', target: branch[1] }));
    expect(harness.calls.branched).toEqual(['c2c4']);
  });

  it('names the move on the control', () => {
    const harness = mount();
    harness.panel.render(model());

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    );
    expect(branch[0]?.textContent).toBe('Play d4 instead');
  });
});

// ── Keyboard ───────────────────────────────────────────────────────────────

describe('keyboard operation', () => {
  it('offers nothing that is not reachable with the keyboard', () => {
    const harness = mount();
    harness.panel.render(model());

    const buttons = controls(harness.root);
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute('type')).toBe('button');
      expect(button.disabled).toBe(false);
    }
  });

  it('branches when a control is activated with the keyboard', () => {
    const harness = mount();
    harness.panel.render(model());

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];
    branch?.dispatchEvent(new FakeEvent({ type: 'keydown', key: 'Enter', target: branch }));
    expect(harness.calls.branched).toEqual(['d2d4']);
  });

  it('selects a branch when a control is activated with the keyboard', () => {
    const harness = mount();
    harness.panel.render(model());

    const select = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'select-branch',
    )[1];
    select?.dispatchEvent(new FakeEvent({ type: 'keydown', key: ' ', target: select }));
    expect(harness.calls.selected).toEqual(['branch-1']);
  });

  it('does not activate a disabled control', () => {
    const harness = mount();
    harness.panel.render(model({ busy: true }));

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];
    branch?.dispatchEvent(new FakeEvent({ type: 'keydown', key: 'Enter', target: branch }));
    expect(harness.calls.branched).toEqual([]);
  });
});

// ── Busy, errors and redraws ───────────────────────────────────────────────

describe('a request in flight', () => {
  it('locks the controls that would start another one', () => {
    const harness = mount();
    harness.panel.render(model({ busy: true }));

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    );
    for (const button of branch) {
      expect(button.disabled).toBe(true);
    }
    const select = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'select-branch',
    );
    for (const button of select) {
      expect(button.disabled).toBe(true);
    }
    const returnButton = findByAttribute(harness.root, 'data-timeline', 'return-mainline');
    expect(returnButton?.disabled).toBe(true);
    const section = descendants(harness.root)[0];
    expect(section?.getAttribute('aria-busy')).toBe('true');
  });

  it('cannot be started twice by a double click', () => {
    const harness = mount();
    harness.panel.render(model());

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];
    branch?.dispatchEvent(new FakeEvent({ type: 'click', target: branch }));
    branch?.dispatchEvent(new FakeEvent({ type: 'click', target: branch }));
    expect(harness.calls.branched).toEqual(['d2d4']);
  });

  it('unlocks again when the request is over', () => {
    const harness = mount();
    harness.panel.render(model());
    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];
    branch?.dispatchEvent(new FakeEvent({ type: 'click', target: branch }));
    expect(branch?.disabled).toBe(true);

    harness.panel.render(model({ busy: false }));
    expect(branch?.disabled).toBe(false);
  });
});

describe('a failure', () => {
  it('shows the failure where the player can act on it', () => {
    const harness = mount();
    harness.panel.render(model({ error: 'That move was not one of the alternatives.' }));

    const error = findByAttribute(harness.root, 'data-timeline', 'error');
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe('That move was not one of the alternatives.');
    expect(error?.getAttribute('role')).toBe('alert');
  });

  it('hides the failure when there is none', () => {
    const harness = mount();
    harness.panel.render(model({ error: 'Something went wrong.' }));
    harness.panel.render(model());

    const error = findByAttribute(harness.root, 'data-timeline', 'error');
    expect(error?.hidden).toBe(true);
    expect(error?.textContent).toBe('');
  });
});

describe('redrawing', () => {
  it('leaves nothing behind when the same model is drawn twice', () => {
    const harness = mount();
    harness.panel.render(model());
    const before = descendants(harness.root).length;
    harness.panel.render(model());

    expect(descendants(harness.root).length).toBe(before);
    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    );
    expect(branch).toHaveLength(3);
  });

  it('does not call back twice for one click', () => {
    const harness = mount();
    harness.panel.render(model());
    harness.panel.render(model());

    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];
    branch?.dispatchEvent(new FakeEvent({ type: 'click', target: branch }));
    expect(harness.calls.branched).toEqual(['d2d4']);
  });

  it('keeps the focus the player had', () => {
    const harness = mount();
    harness.panel.render(model());
    const preview = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'preview',
    )[0];
    preview?.focus();
    harness.panel.render(model());

    expect(harness.dom.document.activeElement).toBe(preview);
  });

  it('keeps the focus when the list has to be rebuilt', () => {
    const harness = mount();
    harness.panel.render(model());
    const preview = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'preview',
    )[0];
    preview?.focus();

    // A new decision point: the alternatives change, so the list is rebuilt.
    harness.panel.render(model({ alternatives: [{ id: 'a2a3', san: 'a3', probability: 0.4 }] }));
    const rebuilt = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'preview',
    )[0];
    expect(rebuilt).toBeDefined();
    expect(harness.dom.document.activeElement).toBe(rebuilt);
  });

  it('keeps the focus on a control that is still there', () => {
    const harness = mount();
    harness.panel.render(model());
    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[1];
    branch?.focus();

    // The same alternatives, but a new branch in the list.
    harness.panel.render(
      model({
        entries: [
          MAINLINE,
          BRANCH,
          {
            branchId: 'branch-2',
            parentBranchId: 'main',
            label: 'Bc4',
            ply: 1,
            san: 'Bc4',
            isMainline: false,
            active: false,
          },
        ],
      }),
    );
    const rebuilt = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[1];
    expect(harness.dom.document.activeElement).toBe(rebuilt);
  });
});

describe('the panel letting go', () => {
  it('takes its listeners with it', () => {
    const harness = mount();
    harness.panel.render(model());
    const branch = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'branch',
    )[0];

    harness.panel.destroy();
    branch?.dispatchEvent(new FakeEvent({ type: 'click', target: branch }));
    expect(harness.calls.branched).toEqual([]);
    expect(harness.root.children).toHaveLength(0);
  });

  it('clears a preview it was showing', () => {
    const harness = mount();
    harness.panel.render(model());
    const preview = findAll(
      harness.root,
      (element) =>
        element.tagName === 'BUTTON' && element.getAttribute('data-timeline') === 'preview',
    )[0];
    preview?.focus();
    expect(harness.calls.previews).toEqual(['d2d4']);

    harness.panel.destroy();
    expect(harness.calls.previews).toEqual(['d2d4', null]);
  });
});

describe('what the panel never offers', () => {
  it('has no draw claim control', () => {
    const harness = mount();
    harness.panel.render(model());

    for (const button of controls(harness.root)) {
      expect(button.textContent.toLowerCase()).not.toContain('claim');
    }
    expect(panelText(harness.root).toLowerCase()).not.toContain('claim');
  });
});

describe('reduced motion', () => {
  it('says so when the player asked for less movement', () => {
    const harness = mount({ reducedMotion: true });
    harness.panel.render(model());

    const section = descendants(harness.root)[0];
    expect(section?.getAttribute('data-reduced-motion')).toBe('true');
  });

  it('follows the preference when it changes', () => {
    const harness = mount({ reducedMotion: false });
    harness.panel.render(model());
    const section = descendants(harness.root)[0];
    expect(section?.getAttribute('data-reduced-motion')).toBe('false');

    harness.dom.media.set(true);
    expect(section?.getAttribute('data-reduced-motion')).toBe('true');
  });
});
