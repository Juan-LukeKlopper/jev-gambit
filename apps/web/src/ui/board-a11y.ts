/**
 * The accessible board.
 *
 * A canvas on its own is invisible to a screen reader and unreachable by
 * keyboard. This module mirrors the board into a DOM grid: sixty-four cells,
 * each with a label saying what stands on it, driven by the arrow keys and
 * activated with Enter or Space.
 *
 * The grid itself is visually hidden, but the board frame it sits in shows
 * where the focus is, and the board draws the cursor square so the keyboard
 * player can see where they are.
 */

import type { Color, Square } from '@jevs-gambit/contracts';

import {
  screenToSquare,
  shiftScreenCell,
  squareToScreen,
  type Orientation,
} from '../game/coordinates.js';
import type { HighlightMap } from '../game/legality.js';
import { pieceLabel } from '../game/glyphs.js';
import type { BoardMap } from '../game/position.js';

/** What the mirror does when the player uses the keyboard. */
export interface BoardMirrorHandlers {
  /** The player activated a square with Enter or Space. */
  readonly onActivate: (square: Square) => void;
  /** The keyboard cursor moved. */
  readonly onCursorChange: (square: Square) => void;
}

const KEY_TO_CURSOR: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

/** The DOM mirror of the board. */
export class BoardMirror {
  readonly #root: HTMLElement;
  readonly #grid: HTMLElement;
  readonly #live: HTMLElement;
  readonly #handlers: BoardMirrorHandlers;
  readonly #cells = new Map<Square, HTMLElement>();
  #orientation: Orientation = 'white';
  #cursor: Square = 'e1';
  #legal = new Set<Square>();

  constructor(root: HTMLElement, handlers: BoardMirrorHandlers) {
    this.#root = root;
    this.#handlers = handlers;

    const grid = document.createElement('div');
    grid.className = 'board-a11y__grid';
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-label', 'Chess board');
    grid.setAttribute('aria-rowcount', '8');
    grid.setAttribute('aria-colcount', '8');
    grid.tabIndex = 0;

    const live = document.createElement('div');
    live.className = 'board-a11y__live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');

    this.#grid = grid;
    this.#live = live;

    for (let row = 0; row < 8; row += 1) {
      const rowElement = document.createElement('div');
      rowElement.setAttribute('role', 'row');
      for (let col = 0; col < 8; col += 1) {
        const cell = document.createElement('div');
        cell.setAttribute('role', 'gridcell');
        const square = screenToSquare({ col, row }, this.#orientation);
        cell.id = `square-${square}`;
        cell.dataset.square = square;
        rowElement.append(cell);
        this.#cells.set(square, cell);
      }
      grid.append(rowElement);
    }

    root.replaceChildren(grid, live);
    this.#root.classList.add('board-a11y');
    this.setCursor(this.#cursor);

    grid.addEventListener('keydown', (event) => {
      this.#handleKeyDown(event);
    });
    grid.addEventListener('focus', () => {
      this.#root.classList.add('is-focused');
    });
    grid.addEventListener('blur', () => {
      this.#root.classList.remove('is-focused');
    });
  }

  /** Turn the board around. */
  setOrientation(orientation: Orientation): void {
    this.#orientation = orientation;
    for (const [square, cell] of this.#cells) {
      cell.id = `square-${square}`;
      cell.dataset.square = square;
    }
  }

  /** Move the keyboard cursor. */
  setCursor(square: Square): void {
    this.#cursor = square;
    const cell = this.#cells.get(square);
    if (cell !== undefined) {
      this.#grid.setAttribute('aria-activedescendant', cell.id);
    }
  }

  /**
   * Say whether the side to move is in check.
   *
   * The board is a canvas and cannot say it, so the grid's own label
   * carries it: a screen reader announces the board as "Chess board - White
   * is in check", and the visible board frame is marked for sighted
   * players.
   */
  setCheck(inCheck: boolean, turn: Color): void {
    const side = turn === 'white' ? 'White' : 'Black';
    const label = inCheck ? `Chess board - ${side} is in check` : 'Chess board';
    this.#grid.setAttribute('aria-label', label);
    if (inCheck) {
      this.#root.dataset.check = side.toLowerCase();
    } else {
      delete this.#root.dataset.check;
    }
  }

  /** Mirror the position. */
  setPosition(board: BoardMap): void {
    for (const [square, cell] of this.#cells) {
      const piece = board.get(square);
      if (piece === undefined) {
        cell.textContent = '';
        cell.setAttribute('aria-label', `${square}, empty`);
        cell.removeAttribute('data-piece');
        continue;
      }
      cell.textContent = '';
      cell.setAttribute('aria-label', `${square}, ${pieceLabel(piece.type, piece.color)}`);
      cell.dataset.piece = `${piece.color}-${piece.type}`;
    }
  }

  /** Mark the selected square and the squares the player may move to. */
  setSelection(selected: Square | null, legal: HighlightMap): void {
    this.#legal = new Set<Square>();
    for (const [from, moves] of legal) {
      if (from === selected) {
        for (const move of moves) {
          this.#legal.add(move.to);
        }
      }
    }
    for (const [square, cell] of this.#cells) {
      const isSelected = square === selected;
      const isTarget = this.#legal.has(square);
      if (isSelected) {
        cell.setAttribute('aria-selected', 'true');
      } else {
        cell.removeAttribute('aria-selected');
      }
      if (isTarget) {
        cell.dataset.target = 'true';
      } else {
        delete cell.dataset.target;
      }
    }
  }

  /**
   * Announce something to the player.
   *
   * Saying the same thing twice would make a screen reader talk over
   * itself, so an unchanged message is ignored.
   */
  announce(message: string): void {
    if (this.#live.textContent === message) {
      return;
    }
    this.#live.textContent = message;
  }

  #handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      this.#handlers.onActivate(this.#cursor);
      return;
    }
    const delta = KEY_TO_CURSOR[event.key];
    if (delta === undefined) {
      return;
    }
    event.preventDefault();
    const cell = squareToScreen(this.#cursor, this.#orientation);
    const next = shiftScreenCell(cell, delta[0], delta[1]);
    if (next === null) {
      return;
    }
    const square = screenToSquare(next, this.#orientation);
    this.setCursor(square);
    this.#handlers.onCursorChange(square);
  }
}
