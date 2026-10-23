/**
 * Arrows on the board.
 *
 * An arrow says something about the position: this is the move being
 * considered, these are the moves the model considered and did not play,
 * this is the move that leads to the position being previewed. They are
 * drawn in the same flat style as the rest of the board — a line with a
 * head, in the same family of colours — so that the board keeps one visual
 * language.
 *
 * The arrows are drawn above the pieces, so that they can be seen at all,
 * and below the rings that mark the selection, so that the square the
 * player is looking at is never hidden.
 *
 * The drawing is kept apart from the scene so that it can be exercised
 * without a browser: the scene hands over a canvas and this module draws
 * on it.
 */

import type { Square } from '@jevs-gambit/contracts';

import type { BoardScene } from './board.js';
import { cellCentre, squareToScreen, type Orientation } from './coordinates.js';

/** What an arrow is saying. */
export type ArrowKind = 'selected' | 'alternative' | 'preview';

/** One arrow. */
export interface ArrowSpec {
  readonly from: Square;
  readonly to: Square;
  readonly kind: ArrowKind;
  /** 0 = the model's own pick; 1..n = alternatives, best first. */
  readonly rank: number;
}

/** The colour of the arrow for the move the player is considering. */
export const SELECTED_ARROW_COLOUR = 0xd9b24a;
/** The colour of the arrow for a move the model considered and did not play. */
export const ALTERNATIVE_ARROW_COLOUR = 0x86b4ff;
/** The colour of the arrow for the position being previewed. */
export const PREVIEW_ARROW_COLOUR = 0xe0674f;
/** The colour of the outline that keeps an arrow readable over a piece. */
export const ARROW_OUTLINE_COLOUR = 0x1b1b21;

/** The colour of each kind of arrow. */
export const ARROW_COLOURS: Readonly<Record<ArrowKind, number>> = {
  selected: SELECTED_ARROW_COLOUR,
  alternative: ALTERNATIVE_ARROW_COLOUR,
  preview: PREVIEW_ARROW_COLOUR,
};

/** How far into the origin square the shaft starts, as a fraction of a square. */
const TAIL_INSET = 0.28;
/** How far short of the target square the point stops, as a fraction of a square. */
const HEAD_INSET = 0.12;
/** The length of the head, as a fraction of a square. */
const HEAD_LENGTH = 0.26;
/** The half angle of the head, in degrees. */
const HEAD_ANGLE = 24;
/** The width of the shaft, as a fraction of a square. */
const SHAFT_WIDTH = 0.115;
/** How much the width of the outline adds to the shaft. */
const OUTLINE_WIDTH = 0.05;
/** How much weaker each rank of arrow is than the one before it. */
const RANK_DECAY = 0.62;
/** How opaque the strongest arrow is. */
const BASE_ALPHA = 0.95;
/** How opaque the weakest arrow is. */
const MIN_ALPHA = 0.22;
/** How opaque the outline of an arrow is, relative to the arrow itself. */
const OUTLINE_ALPHA = 0.55;

/** A point in board pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The shape of one arrow, in board pixels. */
export interface ArrowGeometry {
  /** The tail of the shaft. */
  readonly tail: Point;
  /** The point of the head. */
  readonly tip: Point;
  /** The two barbs of the head. */
  readonly barbs: readonly [Point, Point];
  /** The width of the shaft. */
  readonly width: number;
  /** The colour of the arrow. */
  readonly colour: number;
  /** How opaque the arrow is. */
  readonly alpha: number;
}

/**
 * The drawing the arrows need.
 *
 * Phaser's graphics object satisfies this, and so does a recorder in the
 * tests, which is how the arrows can be checked without a browser.
 */
export interface ArrowCanvas {
  /** Forget everything that has been drawn. */
  clear(): void;
  /** Set the colour of the outline. */
  lineStyle(lineWidth: number, color: number, alpha?: number): void;
  /** Set the colour of the fill. */
  fillStyle(color: number, alpha?: number): void;
  /** Start a new path. */
  beginPath(): void;
  /** Move the pen. */
  moveTo(x: number, y: number): void;
  /** Draw a line to a point. */
  lineTo(x: number, y: number): void;
  /** Close the path. */
  closePath(): void;
  /** Fill the path. */
  fillPath(): void;
  /** Stroke the path. */
  strokePath(): void;
}

/**
 * How strongly an arrow of a given rank is drawn.
 *
 * The rank only orders the arrows; the first one is the strongest and the
 * later ones fade away.
 */
export function arrowAlpha(rank: number): number {
  const step = Math.max(0, rank);
  return Math.max(MIN_ALPHA, BASE_ALPHA * Math.pow(RANK_DECAY, step));
}

/**
 * The shape of one arrow.
 *
 * Returns `null` for an arrow that points nowhere — from and to the same
 * square — because there is nothing to draw.
 */
export function arrowGeometry(
  spec: ArrowSpec,
  orientation: Orientation,
  size: number,
): ArrowGeometry | null {
  const from = cellCentre(squareToScreen(spec.from, orientation), size);
  const to = cellCentre(squareToScreen(spec.to, orientation), size);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1e-6) {
    return null;
  }

  const ux = dx / distance;
  const uy = dy / distance;
  const tailOffset = Math.min(TAIL_INSET * size, distance * 0.4);
  const headOffset = Math.min(HEAD_INSET * size, distance * 0.4);
  const headLength = Math.min(HEAD_LENGTH * size, distance * 0.45);

  const tail = {
    x: from.x + ux * tailOffset,
    y: from.y + uy * tailOffset,
  };
  const tip = {
    x: to.x - ux * headOffset,
    y: to.y - uy * headOffset,
  };
  const base = {
    x: tip.x - ux * headLength,
    y: tip.y - uy * headLength,
  };
  const spread = Math.tan((HEAD_ANGLE * Math.PI) / 180) * headLength;

  return {
    tail: clampPoint(tail, size),
    tip: clampPoint(tip, size),
    barbs: [
      clampPoint({ x: base.x - uy * spread, y: base.y + ux * spread }, size),
      clampPoint({ x: base.x + uy * spread, y: base.y - ux * spread }, size),
    ],
    width: SHAFT_WIDTH * size,
    colour: ARROW_COLOURS[spec.kind],
    alpha: arrowAlpha(spec.rank),
  };
}

/** Draw a list of arrows, replacing whatever was drawn before. */
export function drawArrows(
  canvas: ArrowCanvas,
  arrows: readonly ArrowSpec[],
  orientation: Orientation,
  size: number,
): void {
  canvas.clear();
  for (const spec of arrows) {
    const geometry = arrowGeometry(spec, orientation, size);
    if (geometry === null) {
      continue;
    }
    drawArrow(canvas, geometry);
  }
}

/** Draw one arrow: an outline, the shaft, and the head. */
function drawArrow(canvas: ArrowCanvas, geometry: ArrowGeometry): void {
  const { tail, tip, barbs, width, colour, alpha } = geometry;

  // The outline goes down first, so the arrow reads over a piece and does
  // not look like it has been cut in half by the piece underneath it.
  canvas.lineStyle(width + OUTLINE_WIDTH * width, ARROW_OUTLINE_COLOUR, alpha * OUTLINE_ALPHA);
  canvas.beginPath();
  canvas.moveTo(tail.x, tail.y);
  canvas.lineTo(tip.x, tip.y);
  canvas.strokePath();

  canvas.lineStyle(width, colour, alpha);
  canvas.beginPath();
  canvas.moveTo(tail.x, tail.y);
  canvas.lineTo(tip.x, tip.y);
  canvas.strokePath();

  canvas.lineStyle(width + OUTLINE_WIDTH * width, ARROW_OUTLINE_COLOUR, alpha * OUTLINE_ALPHA);
  canvas.beginPath();
  canvas.moveTo(tip.x, tip.y);
  canvas.lineTo(barbs[0].x, barbs[0].y);
  canvas.lineTo(barbs[1].x, barbs[1].y);
  canvas.closePath();
  canvas.strokePath();

  canvas.fillStyle(colour, alpha);
  canvas.beginPath();
  canvas.moveTo(tip.x, tip.y);
  canvas.lineTo(barbs[0].x, barbs[0].y);
  canvas.lineTo(barbs[1].x, barbs[1].y);
  canvas.closePath();
  canvas.fillPath();
}

/** Keep a point inside the board. */
function clampPoint(point: Point, size: number): Point {
  const limit = size * 8;
  return {
    x: Math.min(Math.max(point.x, 0), limit),
    y: Math.min(Math.max(point.y, 0), limit),
  };
}

/**
 * Which arrows the board is showing.
 *
 * The arrows belong to a position. When the board is put on a different
 * position they no longer mean anything, so they are dropped — but arrows
 * that are set after the board has been re-positioned belong to the new
 * position and are kept. While the board is playing a move the arrows are
 * hidden, because they would be describing a position that is on its way
 * out.
 */
export class ArrowState {
  #specs: readonly ArrowSpec[] = [];
  #token = 0;
  #specToken = 0;
  #animating = false;

  /** Show a new set of arrows, replacing the ones already shown. */
  set(specs: readonly ArrowSpec[]): void {
    this.#specs = [...specs];
    this.#specToken = this.#token;
  }

  /** Show no arrows at all. */
  clear(): void {
    this.#specs = [];
  }

  /** The board has been put on a different position. */
  positionChanged(): void {
    this.#token += 1;
  }

  /** Whether the board is busy playing a move. */
  setAnimating(animating: boolean): void {
    this.#animating = animating;
  }

  /** Whether the board is busy playing a move. */
  get animating(): boolean {
    return this.#animating;
  }

  /** The arrows that belong on the board right now. */
  visible(): readonly ArrowSpec[] {
    if (this.#animating) {
      return [];
    }
    if (this.#specToken !== this.#token) {
      return [];
    }
    return this.#specs;
  }
}

/**
 * Show a set of arrows on the board.
 *
 * The list replaces whatever was shown before: arrows never accumulate.
 */
export function setArrows(scene: BoardScene, arrows: readonly ArrowSpec[]): void {
  scene.setArrows(arrows);
}

/** Take every arrow off the board. */
export function clearArrows(scene: BoardScene): void {
  scene.clearArrows();
}
