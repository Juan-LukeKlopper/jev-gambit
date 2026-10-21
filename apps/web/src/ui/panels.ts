/**
 * The DOM side panels: status, move history, the game's outcome and errors.
 *
 * The panels are plain DOM. They are the accessible half of the interface:
 * everything the board shows is also available here as text, and everything
 * that happens is announced.
 */

import type { Alternative, DecisionSummary, PlayedMove } from '@jevs-gambit/contracts';

import {
  describeStatus,
  formatAlternative,
  formatHistoryRows,
  formatStatusLine,
} from '../game/format.js';
import type { AppState } from '../state/store.js';

/** What the panels do when the player presses a button. */
export interface PanelCallbacks {
  readonly onNewGame: () => void;
  readonly onRetry: () => void;
}

/** The pieces of the interface the panels drive. */
export interface PanelElements {
  readonly statusLine: HTMLElement;
  readonly statusDetail: HTMLElement;
  readonly historyList: HTMLElement;
  readonly errorBox: HTMLElement;
  readonly errorText: HTMLElement;
  readonly retryButton: HTMLButtonElement;
  readonly gameOver: HTMLElement;
  readonly gameOverText: HTMLElement;
  readonly newGameButton: HTMLButtonElement;
}

/**
 * Find the elements the panels drive.
 *
 * @throws Error when the page does not contain the expected markup, which
 * is a build error rather than something to work around at runtime.
 */
export function collectPanels(root: Document): PanelElements {
  const need = <T extends Element>(id: string): T => {
    const element = root.getElementById(id);
    if (element === null) {
      throw new Error(`The page is missing the element #${id}.`);
    }
    return element as unknown as T;
  };
  return {
    statusLine: need<HTMLElement>('status-line'),
    statusDetail: need<HTMLElement>('status-detail'),
    historyList: need<HTMLOListElement>('history-list'),
    errorBox: need<HTMLElement>('error-box'),
    errorText: need<HTMLElement>('error-text'),
    retryButton: need<HTMLButtonElement>('retry-button'),
    gameOver: need<HTMLElement>('game-over'),
    gameOverText: need<HTMLElement>('game-over-text'),
    newGameButton: need<HTMLButtonElement>('new-game-button'),
  };
}

/** Draws the panels from the application state. */
export class Panels {
  readonly #elements: PanelElements;
  readonly #callbacks: PanelCallbacks;

  constructor(elements: PanelElements, callbacks: PanelCallbacks) {
    this.#elements = elements;
    this.#callbacks = callbacks;
    this.#elements.retryButton.addEventListener('click', () => {
      this.#callbacks.onRetry();
    });
    this.#elements.newGameButton.addEventListener('click', () => {
      this.#callbacks.onNewGame();
    });
  }

  /** Redraw every panel from the state. */
  render(state: AppState): void {
    this.#renderStatus(state);
    this.#renderHistory(state.history);
    this.#renderError(state.error);
    this.#renderGameOver(state);
  }

  #renderStatus(state: AppState): void {
    const line = formatStatusLine({
      turn: state.turn,
      humanColor: state.humanColor,
      thinking: state.thinking,
      over: state.status.over,
      result: state.status.result,
      termination: state.status.termination?.kind,
    });
    this.#elements.statusLine.textContent = line;
    this.#elements.statusDetail.textContent = describeDecision(state.decision, state.alternatives);
  }

  #renderHistory(history: readonly PlayedMove[]): void {
    const list = this.#elements.historyList;
    list.replaceChildren();
    const rows = formatHistoryRows(history);
    if (rows.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'history__empty';
      empty.textContent = 'No moves yet.';
      list.append(empty);
      return;
    }
    for (const row of rows) {
      const item = document.createElement('li');
      item.className = 'history__row';
      const number = document.createElement('span');
      number.className = 'history__number';
      number.textContent = `${row.number}.`;
      const white = document.createElement('span');
      white.className = 'history__move';
      white.textContent = row.white;
      item.append(number, white);
      if (row.black !== null) {
        const black = document.createElement('span');
        black.className = 'history__move';
        black.textContent = row.black;
        item.append(black);
      }
      list.append(item);
    }
  }

  #renderError(message: string | null): void {
    const box = this.#elements.errorBox;
    if (message === null) {
      box.hidden = true;
      this.#elements.errorText.textContent = '';
      return;
    }
    box.hidden = false;
    this.#elements.errorText.textContent = message;
  }

  #renderGameOver(state: AppState): void {
    const panel = this.#elements.gameOver;
    if (!state.status.over) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    this.#elements.gameOverText.textContent = describeStatus(state.status);
  }
}

/**
 * A sentence about the model's last decision.
 *
 * The percentages are the model's preference between the legal moves it was
 * offered. They are never described as a chance of winning.
 */
export function describeDecision(
  decision: DecisionSummary | null,
  alternatives: readonly Alternative[],
): string {
  if (decision === null) {
    return '';
  }
  const selected = alternatives.find((alternative) => alternative.id === decision.selectedId);
  const played = selected === undefined ? decision.selectedId : selected.san;
  const parts: string[] = [];
  parts.push(`Jev played ${played} using ${decision.model}.`);
  parts.push(`That decision took ${decision.latencyMs} ms.`);
  if (decision.hasProbabilities && alternatives.length > 0) {
    const shown = alternatives
      .slice(0, 4)
      .map((alternative) => formatAlternative(alternative))
      .join(', ');
    parts.push(`Jev preference between the moves it was offered: ${shown}.`);
  }
  return parts.join(' ');
}
