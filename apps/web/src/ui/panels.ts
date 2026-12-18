/**
 * The DOM side panels: status, move history, the game's outcome and errors.
 *
 * The panels are plain DOM. They are the accessible half of the interface:
 * everything the board shows is also available here as text, and everything
 * that happens is announced.
 *
 * Every control in here works. There is no button that does nothing: the
 * resignation asks first, the PGN download produces a file, and the
 * "change opponent" control goes back to the landing screen.
 */

import type { PlayedMove } from '@jevs-gambit/contracts';

import { describeStatus, formatHistoryRows } from '../game/format.js';
import type { AppState } from '../state/store.js';
import type { Attribution } from './attribution.js';
import { describeDecision, describeOpponent } from './attribution.js';
import { describeCheck, describeClaimable, providerStatusLine } from './status.js';

/** What the panels do when the player presses a button. */
export interface PanelCallbacks {
  /** Start a new game with the same settings. */
  readonly onNewGame: () => void;
  /** Try the failed request again. */
  readonly onRetry: () => void;
  /** Ask whether the player really wants to resign. */
  readonly onResign: () => void;
  /** Resign, having been asked. */
  readonly onConfirmResign: () => void;
  /** Keep playing. */
  readonly onCancelResign: () => void;
  /** Download the game as PGN. */
  readonly onDownloadPgn: () => void;
  /** Go back to the landing screen and choose another opponent. */
  readonly onChangeOpponent: () => void;
}

/** The pieces of the interface the panels drive. */
export interface PanelElements {
  readonly statusLine: HTMLElement;
  readonly statusDetail: HTMLElement;
  readonly opponentNote: HTMLElement;
  readonly checkNote: HTMLElement;
  readonly claimableNote: HTMLElement;
  readonly historyList: HTMLElement;
  readonly errorBox: HTMLElement;
  readonly errorText: HTMLElement;
  readonly retryButton: HTMLButtonElement;
  readonly gameOver: HTMLElement;
  readonly gameOverText: HTMLElement;
  readonly newGameButton: HTMLButtonElement;
  readonly resignButton: HTMLButtonElement;
  readonly resignConfirm: HTMLElement;
  readonly resignConfirmButton: HTMLButtonElement;
  readonly resignCancelButton: HTMLButtonElement;
  readonly pgnButton: HTMLButtonElement;
  readonly changeOpponentButton: HTMLButtonElement;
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
    opponentNote: need<HTMLElement>('opponent-note'),
    checkNote: need<HTMLElement>('check-note'),
    claimableNote: need<HTMLElement>('claimable-note'),
    historyList: need<HTMLOListElement>('history-list'),
    errorBox: need<HTMLElement>('error-box'),
    errorText: need<HTMLElement>('error-text'),
    retryButton: need<HTMLButtonElement>('retry-button'),
    gameOver: need<HTMLElement>('game-over'),
    gameOverText: need<HTMLElement>('game-over-text'),
    newGameButton: need<HTMLButtonElement>('new-game-button'),
    resignButton: need<HTMLButtonElement>('resign-button'),
    resignConfirm: need<HTMLElement>('resign-confirm'),
    resignConfirmButton: need<HTMLButtonElement>('resign-confirm-button'),
    resignCancelButton: need<HTMLButtonElement>('resign-cancel-button'),
    pgnButton: need<HTMLButtonElement>('pgn-button'),
    changeOpponentButton: need<HTMLButtonElement>('change-opponent-button'),
  };
}

/** Draws the panels from the application state. */
export class Panels {
  readonly #elements: PanelElements;
  readonly #callbacks: PanelCallbacks;
  #resignConfirmOpen = false;

  constructor(elements: PanelElements, callbacks: PanelCallbacks) {
    this.#elements = elements;
    this.#callbacks = callbacks;
    this.#elements.retryButton.addEventListener('click', () => {
      this.#callbacks.onRetry();
    });
    this.#elements.newGameButton.addEventListener('click', () => {
      this.#callbacks.onNewGame();
    });
    this.#elements.resignButton.addEventListener('click', () => {
      this.#callbacks.onResign();
    });
    this.#elements.resignConfirmButton.addEventListener('click', () => {
      this.#callbacks.onConfirmResign();
    });
    this.#elements.resignCancelButton.addEventListener('click', () => {
      this.#callbacks.onCancelResign();
    });
    this.#elements.pgnButton.addEventListener('click', () => {
      this.#callbacks.onDownloadPgn();
    });
    this.#elements.changeOpponentButton.addEventListener('click', () => {
      this.#callbacks.onChangeOpponent();
    });
    this.#elements.resignConfirm.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      this.#callbacks.onCancelResign();
    });
  }

  /** Redraw every panel from the state. */
  render(state: AppState, attribution: Attribution): void {
    this.#renderStatus(state, attribution);
    this.#renderHistory(state.history);
    this.#renderError(state.error);
    this.#renderGameOver(state, attribution);
    this.#renderActions(state);
  }

  /** Shows or hides the resignation confirmation. */
  setResignConfirmVisible(visible: boolean): void {
    this.#elements.resignConfirm.hidden = !visible;
    if (visible) {
      this.#resignConfirmOpen = true;
      this.#elements.resignConfirmButton.focus();
      return;
    }
    if (this.#resignConfirmOpen) {
      this.#resignConfirmOpen = false;
      this.#elements.resignButton.focus();
    }
  }

  #renderStatus(state: AppState, attribution: Attribution): void {
    this.#elements.statusLine.textContent = providerStatusLine({
      turn: state.turn,
      humanColor: state.humanColor,
      thinking: state.thinking,
      over: state.status.over,
      result: state.status.result,
      termination: state.status.termination?.kind,
      shortName: attribution.shortName,
    });
    this.#elements.statusDetail.textContent = describeDecision(
      state.decision,
      state.alternatives,
      attribution,
    );
    this.#elements.opponentNote.textContent = describeOpponent(
      attribution,
      state.playMode,
      state.style,
    );

    const check = describeCheck(state.inCheck, state.turn);
    this.#elements.checkNote.textContent = check;
    this.#elements.checkNote.hidden = check === '';

    const claimable = describeClaimable(state.status.claimable);
    this.#elements.claimableNote.textContent = claimable;
    this.#elements.claimableNote.hidden = claimable === '';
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

  #renderGameOver(state: AppState, attribution: Attribution): void {
    const panel = this.#elements.gameOver;
    if (!state.status.over) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const result = describeStatus(state.status);
    const played = `${attribution.label} played this game.`;
    this.#elements.gameOverText.textContent = `${result} ${played}`;
  }

  /** The actions that are available, and the ones that are not. */
  #renderActions(state: AppState): void {
    const playing = state.phase === 'playing' || state.phase === 'over';
    const over = state.status.over;
    this.#elements.newGameButton.disabled = state.pending;
    this.#elements.pgnButton.disabled = state.pending;
    this.#elements.changeOpponentButton.disabled = state.pending;
    this.#elements.resignButton.disabled = !playing || over || state.pending;
    this.#elements.resignButton.hidden = !playing;
  }
}
