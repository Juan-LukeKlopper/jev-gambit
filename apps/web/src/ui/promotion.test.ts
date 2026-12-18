/**
 * The promotion selector.
 *
 * When a pawn reaches the last rank the board stops and asks what the pawn
 * becomes. The choice is made in the DOM so that it works with a keyboard
 * and a screen reader, and the focus goes to the first option so that the
 * keyboard player does not have to hunt for it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PromotionDialog, PROMOTION_ORDER, type PromotionHandlers } from './promotion.js';
import {
  FakeEvent,
  installFakeDom,
  type FakeDom,
  type FakeElement,
} from './timeline/testing/fake-dom.js';

let dom: FakeDom;
let root: FakeElement;
let handlers: PromotionHandlers;

/** Builds the markup the dialog expects, as the page has it. */
function buildMarkup(): void {
  root = dom.document.createElement('div');
  const title = dom.document.createElement('h2');
  title.setAttribute('data-promotion-title', '');
  const options = dom.document.createElement('div');
  options.setAttribute('data-promotion-options', '');
  root.append(title, options);
  // The page's dialog starts hidden.
  root.hidden = true;
  dom.document.body.append(root);
}

beforeEach(() => {
  dom = installFakeDom();
  buildMarkup();
  handlers = {
    onChoose: vi.fn(),
    onCancel: vi.fn(),
  };
});

afterEach(() => {
  dom.restore();
});

describe('the dialog', () => {
  it('refuses to build without its title and its options', () => {
    const bare = dom.document.createElement('div');

    expect(() => new PromotionDialog(bare as unknown as HTMLElement, handlers)).toThrow(
      /missing its title or its options/,
    );
  });

  it('is closed to begin with', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    expect(dialog.isOpen).toBe(false);
  });

  it('opens with one button per promotion piece', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('white');

    const buttons = root.querySelectorAll('button');
    expect(buttons).toHaveLength(PROMOTION_ORDER.length);
    expect(buttons.map((button) => button.dataset.promotion)).toEqual([...PROMOTION_ORDER]);
  });

  it('says which colour is promoting', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('black');

    const title = root.querySelector('[data-promotion-title]');
    expect(title?.textContent).toContain('Black');
  });

  it('labels every button for a screen reader', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('white');

    const labels = root
      .querySelectorAll('button')
      .map((button) => button.getAttribute('aria-label'));
    expect(labels).toContain('Promote to Queen');
    expect(labels).toContain('Promote to Knight');
  });

  it('takes the focus when it opens', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('white');

    expect(dom.document.activeElement).toBe(root.querySelector('button'));
  });

  it('is open while it is on screen', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('white');

    expect(dialog.isOpen).toBe(true);
  });

  it('closes when the player chooses a piece', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');

    const button = root.querySelectorAll('button')[1];
    button?.dispatchEvent(new FakeEvent({ type: 'click', target: button }));

    expect(handlers.onChoose).toHaveBeenCalledWith('r');
    expect(dialog.isOpen).toBe(false);
  });

  it('closes when the player presses Escape', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');

    root.dispatchEvent(new FakeEvent({ type: 'keydown', target: root, key: 'Escape' }));

    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(dialog.isOpen).toBe(false);
  });

  it('ignores a key that is not Escape', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');

    root.dispatchEvent(new FakeEvent({ type: 'keydown', target: root, key: 'a' }));

    expect(handlers.onCancel).not.toHaveBeenCalled();
    expect(dialog.isOpen).toBe(true);
  });

  it('keeps Tab focus inside the promotion choices', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');
    const buttons = root.querySelectorAll('button');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (first === undefined || last === undefined) {
      throw new Error('no promotion buttons');
    }

    // From the last choice, Tab wraps to the first.
    last.focus();
    const forward = new FakeEvent({ type: 'keydown', target: last, key: 'Tab' });
    last.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(dom.document.activeElement).toBe(first);

    // From the first choice, Shift+Tab wraps to the last.
    const backward = new FakeEvent({
      type: 'keydown',
      target: first,
      key: 'Tab',
      shiftKey: true,
    });
    first.dispatchEvent(backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(dom.document.activeElement).toBe(last);
  });

  it('empties its options when it closes', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');

    dialog.close();

    expect(root.querySelectorAll('button')).toHaveLength(0);
  });

  it('gives the focus back to where it was', () => {
    const before = dom.document.createElement('input');
    dom.document.body.append(before);
    before.focus();

    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);
    dialog.open('white');
    dialog.close();

    expect(dom.document.activeElement).toBe(before);
  });

  it('rebuilds its options every time it opens', () => {
    const dialog = new PromotionDialog(root as unknown as HTMLElement, handlers);

    dialog.open('white');
    dialog.open('white');

    expect(root.querySelectorAll('button')).toHaveLength(PROMOTION_ORDER.length);
  });
});
