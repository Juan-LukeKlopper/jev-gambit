/**
 * The arrows on the board.
 */

import { describe, expect, it } from 'vitest';

import {
  ALTERNATIVE_ARROW_COLOUR,
  ArrowState,
  PREVIEW_ARROW_COLOUR,
  SELECTED_ARROW_COLOUR,
  arrowAlpha,
  arrowGeometry,
  clearArrows,
  drawArrows,
  setArrows,
} from './arrows.js';
import type { ArrowCanvas, ArrowSpec } from './arrows.js';
import type { BoardScene } from './board.js';

/** The size of one square, in board pixels. */
const SIZE = 80;
/** The size of the whole board, in board pixels. */
const BOARD = SIZE * 8;

/** A canvas that remembers what was drawn on it. */
class RecordingCanvas implements ArrowCanvas {
  readonly operations: string[] = [];
  readonly points: { readonly x: number; readonly y: number }[] = [];

  clear(): void {
    this.operations.push('clear');
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): void {
    this.operations.push(`line:${color}:${alpha}:${lineWidth}`);
  }

  fillStyle(color: number, alpha = 1): void {
    this.operations.push(`fill:${color}:${alpha}`);
  }

  beginPath(): void {
    this.operations.push('begin');
  }

  moveTo(x: number, y: number): void {
    this.operations.push('move');
    this.points.push({ x, y });
  }

  lineTo(x: number, y: number): void {
    this.operations.push('line');
    this.points.push({ x, y });
  }

  closePath(): void {
    this.operations.push('close');
  }

  fillPath(): void {
    this.operations.push('fillPath');
  }

  strokePath(): void {
    this.operations.push('strokePath');
  }
}

/** A stand-in for the board scene, recording what it is told. */
class StubScene {
  readonly shown: (readonly ArrowSpec[])[] = [];

  setArrows(arrows: readonly ArrowSpec[]): void {
    this.shown.push([...arrows]);
  }

  clearArrows(): void {
    this.shown.push([]);
  }
}

function spec(overrides: Partial<ArrowSpec> = {}): ArrowSpec {
  return { from: 'e2', to: 'e4', kind: 'selected', rank: 0, ...overrides };
}

describe('arrowGeometry', () => {
  it('points from the square it starts on to the square it ends on', () => {
    const geometry = arrowGeometry(spec(), 'white', SIZE);

    expect(geometry).not.toBeNull();
    const arrow = geometry;
    if (arrow === null) {
      return;
    }

    // e2 is the fifth file, second rank; e4 is the same file, fourth rank.
    // The centre of e2 is at (4.5 squares across, 6.5 squares down) and the
    // centre of e4 at (4.5 across, 4.5 down), so the arrow travels upwards.
    expect(arrow.tail.x).toBeCloseTo(4 * SIZE + SIZE / 2, 5);
    expect(arrow.tip.x).toBeCloseTo(4 * SIZE + SIZE / 2, 5);
    expect(arrow.tail.y).toBeLessThan(6 * SIZE + SIZE / 2);
    expect(arrow.tail.y).toBeGreaterThan(5 * SIZE + SIZE / 2);
    expect(arrow.tip.y).toBeGreaterThan(4 * SIZE + SIZE / 2);
    expect(arrow.tip.y).toBeLessThan(5 * SIZE + SIZE / 2);
    // The head points the way the arrow travels.
    expect(arrow.tip.y).toBeLessThan(arrow.tail.y);
  });

  it('follows the board when it is turned round', () => {
    const white = arrowGeometry(spec(), 'white', SIZE);
    const black = arrowGeometry(spec(), 'black', SIZE);

    expect(white).not.toBeNull();
    expect(black).not.toBeNull();
    if (white === null || black === null) {
      return;
    }
    // With Black at the bottom, e2 is at the top of the board and e4 below it.
    expect(black.tip.y).toBeGreaterThan(black.tail.y);
  });

  it('colours the arrow by what it is saying', () => {
    const selected = arrowGeometry(spec({ kind: 'selected' }), 'white', SIZE);
    const alternative = arrowGeometry(spec({ kind: 'alternative' }), 'white', SIZE);
    const preview = arrowGeometry(spec({ kind: 'preview' }), 'white', SIZE);

    expect(selected?.colour).toBe(SELECTED_ARROW_COLOUR);
    expect(alternative?.colour).toBe(ALTERNATIVE_ARROW_COLOUR);
    expect(preview?.colour).toBe(PREVIEW_ARROW_COLOUR);
  });

  it('draws the earlier rank more strongly than the later ones', () => {
    expect(arrowAlpha(0)).toBeGreaterThan(arrowAlpha(1));
    expect(arrowAlpha(1)).toBeGreaterThan(arrowAlpha(2));
    expect(arrowAlpha(2)).toBeGreaterThan(arrowAlpha(9));
    expect(arrowAlpha(-1)).toBe(arrowAlpha(0));
  });

  it('has nothing to draw for an arrow that points at its own square', () => {
    expect(arrowGeometry(spec({ from: 'e4', to: 'e4' }), 'white', SIZE)).toBeNull();
  });
});

describe('drawArrows', () => {
  it('draws one arrow for each move it is given', () => {
    const canvas = new RecordingCanvas();

    drawArrows(canvas, [spec(), spec({ from: 'd2', to: 'd4' })], 'white', SIZE);

    // Each arrow is an outlined shaft, the shaft itself, and an outlined
    // head that is filled in.
    expect(canvas.operations.filter((operation) => operation === 'strokePath')).toHaveLength(6);
    expect(canvas.operations.filter((operation) => operation === 'fillPath')).toHaveLength(2);
  });

  it('forgets the arrows that were drawn before', () => {
    const canvas = new RecordingCanvas();

    drawArrows(canvas, [spec()], 'white', SIZE);
    canvas.operations.length = 0;
    drawArrows(canvas, [spec({ from: 'd2', to: 'd4' })], 'white', SIZE);

    expect(canvas.operations[0]).toBe('clear');
    expect(canvas.operations.filter((operation) => operation === 'strokePath')).toHaveLength(3);
  });

  it('draws nothing for an arrow that points nowhere', () => {
    const canvas = new RecordingCanvas();

    drawArrows(canvas, [spec({ from: 'e4', to: 'e4' })], 'white', SIZE);

    expect(canvas.operations).toEqual(['clear']);
  });

  it('keeps every arrow inside the board', () => {
    const canvas = new RecordingCanvas();

    drawArrows(
      canvas,
      [
        spec({ from: 'a1', to: 'h8' }),
        spec({ from: 'h1', to: 'a8' }),
        spec({ from: 'a8', to: 'h1' }),
        spec({ from: 'h8', to: 'a1' }),
        spec({ from: 'a1', to: 'b2' }),
      ],
      'white',
      SIZE,
    );

    expect(canvas.points.length).toBeGreaterThan(0);
    for (const point of canvas.points) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(BOARD);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(BOARD);
    }
  });
});

describe('ArrowState', () => {
  it('replaces the arrows that were shown before', () => {
    const state = new ArrowState();

    state.set([spec()]);
    state.set([spec({ from: 'd2', to: 'd4' })]);

    expect(state.visible()).toHaveLength(1);
    expect(state.visible()[0]?.from).toBe('d2');
  });

  it('takes every arrow away when it is cleared', () => {
    const state = new ArrowState();

    state.set([spec()]);
    state.clear();

    expect(state.visible()).toHaveLength(0);
  });

  it('does not carry arrows over to another position', () => {
    const state = new ArrowState();

    state.set([spec()]);
    state.positionChanged();

    expect(state.visible()).toHaveLength(0);
  });

  it('keeps the arrows that are set after the board has moved on', () => {
    const state = new ArrowState();

    state.set([spec()]);
    state.positionChanged();
    state.set([spec({ from: 'd2', to: 'd4' })]);

    expect(state.visible()).toHaveLength(1);
    expect(state.visible()[0]?.from).toBe('d2');
  });

  it('hides the arrows while the board is playing a move', () => {
    const state = new ArrowState();

    state.set([spec()]);
    state.setAnimating(true);

    expect(state.visible()).toHaveLength(0);

    state.setAnimating(false);

    expect(state.visible()).toHaveLength(1);
  });
});

describe('the board entry points', () => {
  it('shows the arrows it is given on the scene', () => {
    const scene = new StubScene();

    setArrows(scene as unknown as BoardScene, [spec()]);

    expect(scene.shown).toHaveLength(1);
    expect(scene.shown[0]).toHaveLength(1);
    expect(scene.shown[0]?.[0]?.from).toBe('e2');
  });

  it('takes the arrows off the scene', () => {
    const scene = new StubScene();

    clearArrows(scene as unknown as BoardScene);

    expect(scene.shown).toHaveLength(1);
    expect(scene.shown[0]).toHaveLength(0);
  });
});
