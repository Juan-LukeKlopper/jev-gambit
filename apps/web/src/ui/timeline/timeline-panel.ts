/**
 * The alternate timeline panel.
 *
 * This is the face of Jev's Gambit's defining feature: the move the model
 * played, the moves it considered instead, and the branches that came out of
 * them. The player can look at an alternative on the board, step into it, and
 * come back to the mainline.
 *
 * The panel is **presentational**. It renders DOM from a model object and
 * calls back; it performs no network calls, holds no game state and never
 * decides anything on the model's behalf.
 *
 * Three rules shape everything below.
 *
 *  - **The panel never implies that a move was considered when it was not.**
 *    Only the alternatives the server sent are shown as considered, and only
 *    those get an arrow. A preview of a move the model was never offered
 *    draws nothing.
 *  - **The panel never shows a number the model did not produce.** The
 *    preference numbers are the model's ranking of the moves it was offered,
 *    and they are labelled as such. There is no clock and no confidence.
 *  - **The panel never offers a draw claim.** Claiming is not implemented in
 *    the API (ADR-014); claimable states belong to the status panel.
 */

import type { Alternative } from '@jevs-gambit/contracts';

import { copyFor, MAINLINE_DESCRIPTION, type TimelineCopy } from './copy.js';
import type { TimelineDecisionView, TimelineEntryView } from './model.js';
import './timeline.css';

// ── Wording ────────────────────────────────────────────────────────────────

/** The heading of the panel. */
export const PANEL_HEADING = 'Alternate timeline';

// ── Element ids ────────────────────────────────────────────────────────────

const HEADING_ID = 'jev-timeline-heading';
const NOTE_ID = 'jev-timeline-preference-note';

// ── The model the panel renders from ───────────────────────────────────────

/**
 * Everything the panel shows.
 *
 * The first five fields are the shared contract. `decision`, `modelLabel`
 * and `previewedMoveId` are additions: they are optional, so an application
 * that knows nothing about the model's own move can still use the panel, and
 * one that does can say what was played.
 */
export interface TimelinePanelModel {
  /** Every branch in the timeline, mainline first. */
  readonly entries: readonly TimelineEntryView[];
  /** The alternatives the model considered, most preferred first. */
  readonly alternatives: readonly Alternative[];
  /** False when the provider returned no distribution over the candidates. */
  readonly hasProbabilities: boolean;
  /** True while a request is in flight. */
  readonly busy: boolean;
  /** A failure the player can act on, if the last attempt failed. */
  readonly error: string | null;
  /** What the model played, when the application knows it. */
  readonly decision?: TimelineDecisionView | null;
  /**
   * The name of the model that played, e.g. "Jev" or "Mock (deterministic)".
   *
   * The panel says this name; it never invents one. Without it the panel
   * speaks of "the model", so a decision is never attributed to a provider
   * that did not make it.
   */
  readonly modelLabel?: string | null;
  /** The move the player is previewing, when the application tracks it. */
  readonly previewedMoveId?: string | null;
}

/** What the panel does when the player uses it. */
export interface TimelinePanelCallbacks {
  /** The player chose a branch to look at. */
  readonly onSelectBranch: (branchId: string) => void;
  /** The player asked to go back to the mainline. */
  readonly onReturnToMainline: () => void;
  /** The player started or stopped previewing an alternative. */
  readonly onPreviewAlternative: (moveId: string | null) => void;
  /** The player asked to play an alternative instead. */
  readonly onBranch: (moveId: string) => void;
}

// ── Small helpers ──────────────────────────────────────────────────────────

/** Creates an element with a class name and, optionally, some text. */
function element(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** Creates a button that does one thing. */
function button(className: string, label: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  return node;
}

/** The preference number, as the player sees it. */
export function formatPreference(probability: number): string {
  return `${Math.round(probability * 100)}% preference`;
}

/** The description of one branch, under its label. */
function describeBranch(entry: TimelineEntryView): string {
  if (entry.isMainline) {
    return MAINLINE_DESCRIPTION;
  }
  if (entry.san !== null) {
    return `after ${entry.san}`;
  }
  return `after move ${entry.ply}`;
}

/** Turns a branch identifier into something usable in an element id. */
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-');
}

/** Where the player's focus was, so a redraw can put it back. */
interface FocusSnapshot {
  readonly branchId: string | null;
  readonly moveId: string | null;
  readonly control: string | null;
}

// ── Internal row records ───────────────────────────────────────────────────

/** One alternative, as it is on screen. */
interface AlternativeRow {
  readonly id: string;
  readonly item: HTMLElement;
  readonly preview: HTMLButtonElement;
  readonly preference: HTMLElement;
  readonly branch: HTMLButtonElement;
}

/** One branch, as it is on screen. */
interface BranchRow {
  readonly branchId: string;
  readonly item: HTMLElement;
  readonly button: HTMLButtonElement;
}

// ── The panel ──────────────────────────────────────────────────────────────

/**
 * The alternate timeline.
 *
 * The panel owns its own markup: it builds the DOM once and then updates it
 * in place, so a redraw never throws away the focus the player had, and a
 * redraw with the same model never leaves two copies of anything behind.
 */
export class TimelinePanel {
  readonly #root: HTMLElement;
  readonly #callbacks: TimelinePanelCallbacks;

  readonly #section: HTMLElement;
  readonly #live: HTMLElement;
  readonly #playedHeading: HTMLElement;
  readonly #played: HTMLElement;
  readonly #playedBy: HTMLElement;
  readonly #consideredHeading: HTMLElement;
  readonly #note: HTMLElement;
  readonly #alternativesWrap: HTMLElement;
  readonly #alternativesEmpty: HTMLElement;
  readonly #branches: HTMLElement;
  readonly #returnButton: HTMLButtonElement;
  readonly #error: HTMLElement;

  /** The alternatives list; swapped between `ol` and `ul` when the ranking changes. */
  #alternativesList: HTMLElement;
  /** The alternatives as they are on screen, in the order they are shown. */
  #alternativeRows: AlternativeRow[] = [];
  /** The branches as they are on screen. */
  #branchRows: BranchRow[] = [];

  /** A signature of what the alternatives list currently shows. */
  #alternativesKey: string | null = null;
  /** A signature of what the branch list currently shows. */
  #branchesKey: string | null = null;

  /** The alternative the player is previewing, if any. */
  #previewedMoveId: string | null = null;
  /** True while the model says a request is in flight. */
  #busy = false;
  /** True between asking for something and the next redraw. */
  #requestPending = false;
  /** Whether the panel has been destroyed. */
  #destroyed = false;

  /** Every listener the panel owns, so it can let go of all of them. */
  readonly #cleanups: (() => void)[] = [];
  /** The listeners of the alternatives currently on screen. */
  readonly #alternativeCleanups: (() => void)[] = [];
  /** The listeners of the branches currently on screen. */
  readonly #branchCleanups: (() => void)[] = [];

  constructor(root: HTMLElement, callbacks: TimelinePanelCallbacks) {
    if (typeof document === 'undefined') {
      throw new Error('TimelinePanel needs a DOM.');
    }
    this.#root = root;
    this.#callbacks = callbacks;

    const section = element('section', 'jev-timeline');
    section.setAttribute('aria-labelledby', HEADING_ID);

    const heading = element('h2', 'jev-timeline__heading', PANEL_HEADING);
    heading.id = HEADING_ID;

    const live = element('p', 'jev-timeline__live');
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    live.setAttribute('data-timeline', 'live');

    // What the model played.
    const playedSection = element('div', 'jev-timeline__section');
    const playedHeading = element('h3', 'jev-timeline__subheading');
    const played = element('p', 'jev-timeline__played');
    played.setAttribute('data-timeline', 'played');
    const playedBy = element('p', 'jev-timeline__meta');
    playedBy.setAttribute('data-timeline', 'played-by');
    playedSection.append(playedHeading, played, playedBy);

    // The alternatives the model considered.
    const alternativesSection = element('div', 'jev-timeline__section');
    const consideredHeading = element('h3', 'jev-timeline__subheading');
    const note = element('p', 'jev-timeline__note');
    note.id = NOTE_ID;
    const alternativesWrap = element('div', 'jev-timeline__alternatives-wrap');
    const alternativesList = document.createElement('ol');
    alternativesList.className = 'jev-timeline__alternatives';
    alternativesList.setAttribute('data-timeline', 'alternatives');
    alternativesWrap.append(alternativesList);
    const alternativesEmpty = element('p', 'jev-timeline__empty');
    alternativesEmpty.setAttribute('data-timeline', 'alternatives-empty');
    alternativesEmpty.hidden = true;
    alternativesSection.append(consideredHeading, note, alternativesWrap, alternativesEmpty);

    // The branches.
    const branchesSection = element('div', 'jev-timeline__section');
    const branchesHeading = element('h3', 'jev-timeline__subheading', 'Branches');
    const branches = element('ul', 'jev-timeline__branches');
    branches.setAttribute('data-timeline', 'branches');
    const returnButton = button('jev-timeline__return', 'Back to the mainline');
    returnButton.setAttribute('data-timeline', 'return-mainline');
    returnButton.hidden = true;
    branchesSection.append(branchesHeading, branches, returnButton);

    // The failure, if there is one.
    const error = element('p', 'jev-timeline__error');
    error.setAttribute('role', 'alert');
    error.setAttribute('data-timeline', 'error');
    error.hidden = true;

    section.append(heading, live, playedSection, alternativesSection, branchesSection, error);

    this.#section = section;
    this.#live = live;
    this.#playedHeading = playedHeading;
    this.#played = played;
    this.#playedBy = playedBy;
    this.#consideredHeading = consideredHeading;
    this.#note = note;
    this.#alternativesWrap = alternativesWrap;
    this.#alternativesList = alternativesList;
    this.#alternativesEmpty = alternativesEmpty;
    this.#branches = branches;
    this.#returnButton = returnButton;
    this.#error = error;

    this.#root.replaceChildren(section);
    this.#listen(this.#returnButton, 'click', () => {
      this.#runRequest(() => {
        this.#callbacks.onReturnToMainline();
      });
    });
    this.#watchMotionPreference();
  }

  /**
   * Draw the panel from a model.
   *
   * Safe to call as often as the application likes: the DOM is updated in
   * place, and the parts that are rebuilt are rebuilt only when what they
   * show has actually changed.
   */
  render(model: TimelinePanelModel): void {
    if (this.#destroyed) {
      return;
    }
    this.#busy = model.busy;
    this.#requestPending = model.busy;
    this.#section.setAttribute('aria-busy', model.busy ? 'true' : 'false');

    // Every sentence the panel says is built from the name of the model that
    // played, so a decision is never attributed to a provider that did not
    // make it.
    const copy = copyFor(model.modelLabel);

    this.#renderPlayed(model, copy);
    this.#renderAlternatives(model, copy);
    this.#renderBranches(model);
    this.#renderError(model);
    this.#renderLive(model, copy);
    this.#updateDisabled();
    this.#updatePreviewHighlight(model);
  }

  /**
   * Let go of everything the panel owns.
   *
   * The panel is a view: when the element that holds it is discarded, the
   * panel takes its listeners with it.
   */
  destroy(): void {
    if (this.#destroyed) {
      return;
    }
    this.#destroyed = true;
    // A preview that is still showing belongs to the board, not to a panel
    // that is going away.
    if (this.#previewedMoveId !== null) {
      this.#previewedMoveId = null;
      this.#callbacks.onPreviewAlternative(null);
    }
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length)) {
      cleanup();
    }
    for (const cleanup of this.#alternativeCleanups.splice(0)) {
      cleanup();
    }
    for (const cleanup of this.#branchCleanups.splice(0)) {
      cleanup();
    }
    this.#root.replaceChildren();
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  /** What the model played, and which model it was. */
  #renderPlayed(model: TimelinePanelModel, copy: TimelineCopy): void {
    this.#playedHeading.textContent = copy.playedHeading;

    const decision = model.decision ?? null;
    const played = decision?.san ?? decision?.moveId ?? null;
    this.#played.textContent = played === null ? copy.playedMoveUnknown : copy.playedMove(played);

    const provider = decision?.provider ?? null;
    const name = decision?.model ?? null;
    if (name === null && provider === null) {
      this.#playedBy.textContent = '';
      this.#playedBy.hidden = true;
      return;
    }
    let text: string;
    if (name === null) {
      text = `Provider: ${provider ?? 'unknown'}`;
    } else if (provider !== null && provider !== name) {
      text = `Model: ${name} (provider: ${provider})`;
    } else {
      text = `Model: ${name}`;
    }
    this.#playedBy.textContent = text;
    this.#playedBy.hidden = false;
  }

  /** The alternatives the model considered, most preferred first. */
  #renderAlternatives(model: TimelinePanelModel, copy: TimelineCopy): void {
    const ranked = model.hasProbabilities;
    this.#consideredHeading.textContent = copy.consideredHeading;
    this.#note.textContent = ranked ? copy.preferenceNote : copy.noRankingNote;

    const key = `${ranked ? 'ranked' : 'unranked'}|${model.alternatives
      .map((alternative) => alternative.id)
      .join(',')}`;
    if (key !== this.#alternativesKey) {
      this.#alternativesKey = key;
      const focus = this.#captureFocus();
      this.#rebuildAlternatives(model, ranked);
      this.#restoreFocus(focus);
    } else {
      this.#updateAlternatives(model, ranked);
    }

    const empty = model.alternatives.length === 0;
    this.#alternativesEmpty.textContent = empty ? copy.noAlternativesNote : '';
    this.#alternativesEmpty.hidden = !empty;
    this.#alternativesList.hidden = empty;
  }

  /** Builds the alternatives list from scratch. */
  #rebuildAlternatives(model: TimelinePanelModel, ranked: boolean): void {
    for (const cleanup of this.#alternativeCleanups.splice(0)) {
      cleanup();
    }

    // An ordered list says "these are in order"; an unordered one does not.
    // A provider that returned no distribution gave no order, so the list
    // must not claim one.
    const wanted = ranked ? 'OL' : 'UL';
    if (this.#alternativesList.tagName !== wanted) {
      const replacement = document.createElement(wanted.toLowerCase());
      replacement.className = 'jev-timeline__alternatives';
      replacement.setAttribute('data-timeline', 'alternatives');
      this.#alternativesWrap.replaceChildren(replacement);
      this.#alternativesList = replacement;
    }

    const rows: AlternativeRow[] = [];
    const items: HTMLElement[] = [];

    for (const [index, alternative] of model.alternatives.entries()) {
      const item = element('li', 'jev-timeline__alternative');
      item.setAttribute('data-move-id', alternative.id);
      item.setAttribute('data-rank', String(index + 1));

      const preview = button('jev-timeline__preview', alternative.san);
      preview.setAttribute('data-timeline', 'preview');
      preview.setAttribute('data-move-id', alternative.id);
      preview.setAttribute('aria-describedby', NOTE_ID);
      preview.setAttribute('aria-label', `Preview ${alternative.san} on the board`);

      const preference = element('span', 'jev-timeline__preference');
      preference.setAttribute('data-timeline', 'preference');

      const branch = button('jev-timeline__branch-button', `Play ${alternative.san} instead`);
      branch.setAttribute('data-timeline', 'branch');
      branch.setAttribute('data-move-id', alternative.id);

      item.append(preview, preference, branch);
      items.push(item);
      rows.push({ id: alternative.id, item, preview, preference, branch });
    }

    this.#alternativesList.replaceChildren(...items);
    this.#alternativeRows = rows;

    this.#updateAlternatives(model, ranked);
    this.#wireAlternativeRows(rows);
  }

  /** Updates the parts of the alternatives that change without the list changing. */
  #updateAlternatives(model: TimelinePanelModel, ranked: boolean): void {
    for (const [index, alternative] of model.alternatives.entries()) {
      const row = this.#alternativeRows[index];
      if (row?.id !== alternative.id) {
        continue;
      }
      row.preference.textContent = ranked ? formatPreference(alternative.probability) : '';
      row.preference.hidden = !ranked;
      row.preview.setAttribute('aria-label', `Preview ${alternative.san} on the board`);
      row.branch.textContent = `Play ${alternative.san} instead`;
      if (ranked) {
        row.item.setAttribute('aria-posinset', String(index + 1));
        row.item.setAttribute('aria-setsize', String(model.alternatives.length));
      } else {
        row.item.removeAttribute('aria-posinset');
        row.item.removeAttribute('aria-setsize');
      }
    }
  }

  /** The branches, the active one and the way back to the mainline. */
  #renderBranches(model: TimelinePanelModel): void {
    const key = model.entries
      .map((entry) => `${entry.branchId}|${entry.label}|${entry.san ?? ''}|${entry.ply}`)
      .join('|');
    if (key !== this.#branchesKey) {
      this.#branchesKey = key;
      const focus = this.#captureFocus();
      this.#rebuildBranches(model);
      this.#restoreFocus(focus);
    } else {
      this.#updateBranches(model);
    }

    const active = model.entries.find((entry) => entry.active) ?? null;
    this.#returnButton.hidden = active === null || active.isMainline;
  }

  /** Builds the branch list from scratch. */
  #rebuildBranches(model: TimelinePanelModel): void {
    for (const cleanup of this.#branchCleanups.splice(0)) {
      cleanup();
    }

    const rows: BranchRow[] = [];
    const items: HTMLElement[] = [];

    for (const entry of model.entries) {
      const item = element('li', 'jev-timeline__branch');
      item.setAttribute('data-branch-id', entry.branchId);
      if (entry.isMainline) {
        item.classList.add('jev-timeline__branch--mainline');
      }

      const descriptionId = `jev-timeline-branch-${slug(entry.branchId)}-description`;
      const select = button('jev-timeline__branch-button', entry.label);
      select.setAttribute('data-timeline', 'select-branch');
      select.setAttribute('data-branch-id', entry.branchId);
      select.setAttribute('aria-describedby', descriptionId);

      const description = element('span', 'jev-timeline__branch-meta', describeBranch(entry));
      description.id = descriptionId;

      item.append(select, description);
      items.push(item);
      rows.push({ branchId: entry.branchId, item, button: select });
    }

    this.#branches.replaceChildren(...items);
    this.#branchRows = rows;

    this.#updateBranches(model);
    this.#wireBranchRows(rows);
  }

  /** Updates the parts of the branch list that change without the list changing. */
  #updateBranches(model: TimelinePanelModel): void {
    for (const row of this.#branchRows) {
      const entry = model.entries.find((candidate) => candidate.branchId === row.branchId);
      if (entry === undefined) {
        continue;
      }
      if (entry.active) {
        row.button.setAttribute('aria-current', 'true');
        row.item.classList.add('is-active');
      } else {
        row.button.removeAttribute('aria-current');
        row.item.classList.remove('is-active');
      }
    }
  }

  /** The failure the player can act on. */
  #renderError(model: TimelinePanelModel): void {
    if (model.error === null) {
      this.#error.textContent = '';
      this.#error.hidden = true;
      return;
    }
    this.#error.textContent = model.error;
    this.#error.hidden = false;
  }

  /** What the panel is showing, said out loud. */
  #renderLive(model: TimelinePanelModel, copy: TimelineCopy): void {
    const active = model.entries.find((entry) => entry.active) ?? null;
    const parts: string[] = [];
    if (active === null) {
      parts.push('Alternate timeline: no branch is showing.');
    } else {
      parts.push(`Alternate timeline: ${active.label} is active.`);
    }
    parts.push(copy.alternativesCount(model.alternatives.length));
    if (this.#busy) {
      parts.push('Working...');
    }
    const message = parts.join(' ');
    if (this.#live.textContent !== message) {
      this.#live.textContent = message;
    }
  }

  // ── Behaviour ────────────────────────────────────────────────────────────

  /** Wires the listeners of one set of alternative rows. */
  #wireAlternativeRows(rows: readonly AlternativeRow[]): void {
    for (const row of rows) {
      const id = row.id;
      this.#listen(
        row.item,
        'mouseenter',
        () => {
          this.#setPreview(id);
        },
        this.#alternativeCleanups,
      );
      this.#listen(
        row.item,
        'mouseleave',
        () => {
          this.#clearPreview();
        },
        this.#alternativeCleanups,
      );
      this.#listen(
        row.item,
        'focusin',
        () => {
          this.#setPreview(id);
        },
        this.#alternativeCleanups,
      );
      this.#listen(
        row.item,
        'focusout',
        (event) => {
          const next = (event as FocusEvent).relatedTarget;
          if (next === null || !row.item.contains(next as Node)) {
            this.#clearPreview();
          }
        },
        this.#alternativeCleanups,
      );
      this.#listen(
        row.branch,
        'click',
        () => {
          this.#runRequest(() => {
            this.#callbacks.onBranch(id);
          });
        },
        this.#alternativeCleanups,
      );
    }
  }

  /** Wires the listeners of one set of branch rows. */
  #wireBranchRows(rows: readonly BranchRow[]): void {
    for (const row of rows) {
      const branchId = row.branchId;
      this.#listen(
        row.button,
        'click',
        () => {
          this.#runRequest(() => {
            this.#callbacks.onSelectBranch(branchId);
          });
        },
        this.#branchCleanups,
      );
    }
  }

  /**
   * Starts a request, unless one is already on its way.
   *
   * The lock is set before the callback runs, so a double click cannot start
   * two requests, and it is released by the next redraw.
   */
  #runRequest(action: () => void): void {
    if (this.#busy || this.#requestPending) {
      return;
    }
    this.#requestPending = true;
    this.#updateDisabled();
    action();
  }

  /** Starts previewing an alternative. */
  #setPreview(moveId: string): void {
    if (this.#previewedMoveId === moveId) {
      return;
    }
    this.#previewedMoveId = moveId;
    this.#updatePreviewHighlight();
    this.#callbacks.onPreviewAlternative(moveId);
  }

  /** Stops previewing. */
  #clearPreview(): void {
    if (this.#previewedMoveId === null) {
      return;
    }
    this.#previewedMoveId = null;
    this.#updatePreviewHighlight();
    this.#callbacks.onPreviewAlternative(null);
  }

  /**
   * Where the player's focus is, if it is in the panel.
   *
   * A redraw that rebuilds a list would otherwise throw the focus away, which
   * is exactly the moment a keyboard player can least afford to lose it.
   */
  #captureFocus(): FocusSnapshot {
    const empty: FocusSnapshot = { branchId: null, moveId: null, control: null };
    const active = document.activeElement;
    if (active === null || !this.#section.contains(active)) {
      return empty;
    }
    return {
      branchId: active.getAttribute('data-branch-id'),
      moveId: active.getAttribute('data-move-id'),
      control: active.getAttribute('data-timeline'),
    };
  }

  /** Puts the focus back where it was, if the control still exists. */
  #restoreFocus(snapshot: FocusSnapshot): void {
    if (snapshot.control === 'select-branch' && snapshot.branchId !== null) {
      const row = this.#branchRows.find((candidate) => candidate.branchId === snapshot.branchId);
      if (row !== undefined) {
        row.button.focus();
        return;
      }
      // The branch is gone. Keep the keyboard inside the panel.
      this.#branchRows[0]?.button.focus();
      return;
    }
    if (snapshot.moveId === null) {
      return;
    }
    const row = this.#alternativeRows.find((candidate) => candidate.id === snapshot.moveId);
    if (row === undefined) {
      // The alternative is gone. Keep the keyboard inside the panel.
      this.#alternativeRows[0]?.preview.focus();
      return;
    }
    if (snapshot.control === 'branch') {
      row.branch.focus();
      return;
    }
    row.preview.focus();
  }

  /** Marks the previewed alternative. */
  #updatePreviewHighlight(model?: TimelinePanelModel): void {
    if (model?.previewedMoveId !== undefined) {
      this.#previewedMoveId = model.previewedMoveId;
    }
    for (const row of this.#alternativeRows) {
      if (row.id === this.#previewedMoveId) {
        row.item.classList.add('is-previewed');
      } else {
        row.item.classList.remove('is-previewed');
      }
    }
  }

  /** Locks the controls that would start another request. */
  #updateDisabled(): void {
    const locked = this.#busy || this.#requestPending;
    for (const row of this.#alternativeRows) {
      row.branch.disabled = locked;
    }
    for (const row of this.#branchRows) {
      row.button.disabled = locked;
    }
    this.#returnButton.disabled = locked;
  }

  /**
   * Follows the player's motion preference.
   *
   * The panel's own stylesheet keeps every transition inside a
   * "no-preference" query; this marker tells the rest of the interface that
   * the player asked for less movement, so anything else that animates can
   * sit still too.
   */
  #watchMotionPreference(): void {
    const media = motionPreference();
    if (media === null) {
      return;
    }
    const apply = (): void => {
      this.#section.setAttribute('data-reduced-motion', media.matches ? 'true' : 'false');
    };
    apply();
    if (typeof media.addEventListener === 'function') {
      const listener = (): void => {
        apply();
      };
      media.addEventListener('change', listener);
      this.#cleanups.push(() => {
        media.removeEventListener('change', listener);
      });
    }
  }

  /** Adds a listener and remembers how to take it off again. */
  #listen(
    element: HTMLElement,
    type: string,
    handler: (event: Event) => void,
    registry: (() => void)[] = this.#cleanups,
  ): void {
    element.addEventListener(type, handler);
    registry.push(() => {
      element.removeEventListener(type, handler);
    });
  }
}

/**
 * The player's motion preference, if the browser can be asked.
 *
 * Returns `null` where there is no `matchMedia` at all, which is the case
 * outside a browser.
 */
function motionPreference(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)');
}
