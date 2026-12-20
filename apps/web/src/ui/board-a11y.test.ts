/**
 * The accessible board mirror.
 *
 * A canvas is invisible to a screen reader and unreachable by keyboard, so
 * the board is mirrored into a DOM grid of sixty-four cells. The properties
 * that matter here are that every cell says what stands on it, that the
 * arrow keys move the cursor without wrapping around the edge of the board,
 * and that the announcement region does not repeat itself.
 */

import type { LegalMove, Square } from '@jevs-gambit/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildHighlightMap } from '../game/legality.js';
import { parseFenBoard } from '../game/position.js';
import { BoardMirror, type BoardMirrorHandlers } from './board-a11y.js';
import {
  FakeEvent,
  installFakeDom,
  type FakeDom,
  type FakeElement,
} from './timeline/testing/fake-dom.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** A legal move, for the highlight map. */
function move(id: string, from: Square, to: Square): LegalMove {
  return { id, san: id, from, to, piece: 'p' };
}

let dom: FakeDom;
let root: FakeElement;
let handlers: BoardMirrorHandlers;

/** Builds the mirror on a fresh root element. */
function build(): BoardMirror {
  root = dom.document.createElement('div');
  dom.document.body.append(root);
  return new BoardMirror(root as unknown as HTMLElement, handlers);
}

/** The cell of a square. */
function cellFor(square: Square): FakeElement {
  const element = root.querySelector(`[id="square-${square}"]`);
  if (element === null) {
    throw new Error(`no cell for ${square}`);
  }
  return element;
}

beforeEach(() => {
  dom = installFakeDom();
  handlers = {
    onActivate: vi.fn(),
    onCursorChange: vi.fn(),
  };
});

afterEach(() => {
  dom.restore();
});

describe('the mirror', () => {
  it('builds sixty-four cells', () => {
    build();

    expect(root.querySelectorAll('[role="gridcell"]')).toHaveLength(64);
  });

  it('builds eight rows', () => {
    build();

    expect(root.querySelectorAll('[role="row"]')).toHaveLength(8);
  });

  it('gives every cell the identifier of its square', () => {
    build();

    expect(cellFor('e4').getAttribute('id')).toBe('square-e4');
    expect(cellFor('a1').getAttribute('id')).toBe('square-a1');
  });

  it('marks the frame as the accessible board', () => {
    build();

    expect(root.classList.contains('board-a11y')).toBe(true);
  });

  it('starts the cursor on e1 and says so', () => {
    build();

    const grid = root.querySelector('[role="grid"]');
    expect(grid?.getAttribute('aria-activedescendant')).toBe('square-e1');
  });
});

describe('the position', () => {
  it('says what stands on every square', () => {
    const mirror = build();
    const board = parseFenBoard(START);

    mirror.setPosition(board);

    expect(cellFor('e1').getAttribute('aria-label')).toBe('e1, white king');
    expect(cellFor('e2').getAttribute('aria-label')).toBe('e2, white pawn');
    expect(cellFor('e8').getAttribute('aria-label')).toBe('e8, black king');
  });

  it('says that an empty square is empty', () => {
    const mirror = build();

    mirror.setPosition(parseFenBoard(START));

    expect(cellFor('e4').getAttribute('aria-label')).toBe('e4, empty');
  });

  it('removes the piece attribute from a square that has been emptied', () => {
    const mirror = build();
    const board = parseFenBoard(START);

    mirror.setPosition(board);
    mirror.setPosition(new Map());

    expect(cellFor('e1').hasAttribute('data-piece')).toBe(false);
  });
});

describe('the selection', () => {
  it('marks the selected square and the squares it may move to', () => {
    const mirror = build();
    const moves = [move('e2e4', 'e2', 'e4'), move('e2e3', 'e2', 'e3')];

    mirror.setSelection('e2', buildHighlightMap(moves));

    expect(cellFor('e2').getAttribute('aria-selected')).toBe('true');
    expect(cellFor('e4').dataset.target).toBe('true');
    expect(cellFor('e3').dataset.target).toBe('true');
    expect(cellFor('e5').dataset.target).toBeUndefined();
  });

  it('clears the selection when nothing is selected', () => {
    const mirror = build();
    const moves = [move('e2e4', 'e2', 'e4')];

    mirror.setSelection('e2', buildHighlightMap(moves));
    mirror.setSelection(null, buildHighlightMap(moves));

    expect(cellFor('e2').hasAttribute('aria-selected')).toBe(false);
    expect(cellFor('e4').dataset.target).toBeUndefined();
  });

  it('ignores the moves of another square', () => {
    const mirror = build();
    const moves = [move('d2d4', 'd2', 'd4')];

    mirror.setSelection('e2', buildHighlightMap(moves));

    expect(cellFor('d4').dataset.target).toBeUndefined();
  });
});

describe('the check', () => {
  it('is not announced when nobody is in check', () => {
    const mirror = build();

    mirror.setCheck(false, 'white');

    const grid = root.querySelector('[role="grid"]');
    expect(grid?.getAttribute('aria-label')).toBe('Chess board');
    expect(root.dataset.check).toBeUndefined();
  });

  it('is announced with the name of the side to move', () => {
    const mirror = build();

    mirror.setCheck(true, 'black');

    const grid = root.querySelector('[role="grid"]');
    expect(grid?.getAttribute('aria-label')).toBe('Chess board - Black is in check');
    expect(root.dataset.check).toBe('black');
  });

  it('is announced for White too', () => {
    const mirror = build();

    mirror.setCheck(true, 'white');

    expect(root.dataset.check).toBe('white');
  });
});

describe('the announcement', () => {
  it('says what it is told', () => {
    const mirror = build();

    mirror.announce('Black played c5');

    const live = root.querySelector('[role="status"]');
    expect(live?.textContent).toBe('Black played c5');
  });

  it('does not say the same thing twice', () => {
    const mirror = build();

    mirror.announce('Black played c5');
    mirror.announce('Black played c5');

    const live = root.querySelector('[role="status"]');
    expect(live?.textContent).toBe('Black played c5');
  });
});

describe('the keyboard', () => {
  it('moves the cursor with the arrow keys', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowUp' }));

    expect(handlers.onCursorChange).toHaveBeenCalledWith('e2');
  });

  it('moves the cursor to the left and to the right', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowRight' }));
    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowLeft' }));

    expect(handlers.onCursorChange).toHaveBeenNthCalledWith(1, 'f1');
    expect(handlers.onCursorChange).toHaveBeenNthCalledWith(2, 'e1');
  });

  it('does not wrap around the edge of the board', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    // From e1, four steps to the left reach the a-file.
    for (let step = 0; step < 4; step += 1) {
      grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowLeft' }));
    }
    expect(handlers.onCursorChange).toHaveBeenCalledTimes(4);
    expect(handlers.onCursorChange).toHaveBeenLastCalledWith('a1');

    // One more step would leave the board, so the cursor stays where it is.
    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowLeft' }));

    expect(handlers.onCursorChange).toHaveBeenCalledTimes(4);
  });

  it('ignores a key it does not know', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'a' }));

    expect(handlers.onCursorChange).not.toHaveBeenCalled();
  });

  it('activates the square under the cursor with Enter', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'Enter' }));

    expect(handlers.onActivate).toHaveBeenCalledWith('e1');
  });

  it('activates the square under the cursor with Space', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: ' ' }));

    expect(handlers.onActivate).toHaveBeenCalledWith('e1');
  });

  it('activates the square under the cursor with the legacy Space name', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'Spacebar' }));

    expect(handlers.onActivate).toHaveBeenCalledWith('e1');
  });

  it('says which square is active after the cursor moved', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'keydown', target: grid, key: 'ArrowUp' }));

    expect(grid?.getAttribute('aria-activedescendant')).toBe('square-e2');
  });
});

describe('the focus', () => {
  it('marks the frame while the grid has the focus', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'focus', target: grid }));

    expect(root.classList.contains('is-focused')).toBe(true);
  });

  it('unmarks the frame when the grid loses the focus', () => {
    build();
    const grid = root.querySelector('[role="grid"]');

    grid?.dispatchEvent(new FakeEvent({ type: 'focus', target: grid }));
    grid?.dispatchEvent(new FakeEvent({ type: 'blur', target: grid }));

    expect(root.classList.contains('is-focused')).toBe(false);
  });
});

describe('the orientation', () => {
  it('turns the board around', () => {
    const mirror = build();

    mirror.setOrientation('black');

    // The cell for a square keeps its identifier; only the geometry moves.
    expect(cellFor('e4').getAttribute('id')).toBe('square-e4');
    expect(cellFor('e4').dataset.square).toBe('e4');
  });
});
