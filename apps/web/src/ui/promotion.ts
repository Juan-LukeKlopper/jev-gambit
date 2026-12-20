/**
 * The promotion selector.
 *
 * When the player's pawn reaches the last rank the board stops and asks
 * which piece the pawn becomes. The choice is made in the DOM, over the
 * board, so it works with a keyboard and a screen reader as well as with a
 * pointer.
 */

import type { Color, PromotionPiece } from '@jevs-gambit/contracts';

import { glyphFor } from '../game/glyphs.js';

/** The order the promotion pieces are offered in. */
export const PROMOTION_ORDER: readonly PromotionPiece[] = ['q', 'r', 'b', 'n'];

/** The names of the promotion pieces. */
const PROMOTION_NAMES: Readonly<Record<PromotionPiece, string>> = {
  q: 'Queen',
  r: 'Rook',
  b: 'Bishop',
  n: 'Knight',
};

/** What the dialog does when the player decides. */
export interface PromotionHandlers {
  readonly onChoose: (piece: PromotionPiece) => void;
  readonly onCancel: () => void;
}

/** The promotion dialog. */
export class PromotionDialog {
  readonly #root: HTMLElement;
  readonly #title: HTMLElement;
  readonly #options: HTMLElement;
  readonly #handlers: PromotionHandlers;
  #previousFocus: Element | null = null;

  constructor(root: HTMLElement, handlers: PromotionHandlers) {
    this.#root = root;
    this.#handlers = handlers;
    const title = root.querySelector<HTMLElement>('[data-promotion-title]');
    const options = root.querySelector<HTMLElement>('[data-promotion-options]');
    if (title === null || options === null) {
      throw new Error('The promotion dialog is missing its title or its options.');
    }
    this.#title = title;
    this.#options = options;

    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
        this.#handlers.onCancel();
        return;
      }
      if (event.key === 'Tab') {
        this.#trapTab(event);
      }
    });
  }

  /** Keep keyboard focus on the four promotion choices. */
  #trapTab(event: KeyboardEvent): void {
    const buttons = Array.from(this.#options.querySelectorAll<HTMLButtonElement>('button'));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (first === undefined || last === undefined) {
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !buttons.includes(active as HTMLButtonElement))) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && (active === last || !buttons.includes(active as HTMLButtonElement))) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Whether the dialog is on screen. */
  get isOpen(): boolean {
    return !this.#root.hidden;
  }

  /** Show the dialog for a pawn of the given colour. */
  open(color: Color): void {
    this.#previousFocus = document.activeElement;
    this.#title.textContent = `Promote to... (${color === 'white' ? 'White' : 'Black'})`;
    this.#options.replaceChildren();

    for (const piece of PROMOTION_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'promotion__option';
      button.dataset.promotion = piece;
      button.setAttribute('aria-label', `Promote to ${PROMOTION_NAMES[piece]}`);
      const glyph = document.createElement('span');
      glyph.className = 'promotion__glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = glyphFor(piece, color, true);
      const label = document.createElement('span');
      label.className = 'promotion__label';
      label.textContent = PROMOTION_NAMES[piece];
      button.append(glyph, label);
      button.addEventListener('click', () => {
        this.close();
        this.#handlers.onChoose(piece);
      });
      this.#options.append(button);
    }

    this.#root.hidden = false;
    const first = this.#options.querySelector<HTMLButtonElement>('button');
    first?.focus();
  }

  /** Hide the dialog. */
  close(): void {
    this.#root.hidden = true;
    this.#options.replaceChildren();
    if (this.#previousFocus instanceof HTMLElement) {
      this.#previousFocus.focus();
    }
    this.#previousFocus = null;
  }
}
