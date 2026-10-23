/**
 * Pointer and touch handling.
 *
 * Two gestures are supported and they share one code path:
 *
 *  - **Tap** — press and release on the same square. Pressing one of the
 *    player's own pieces picks it up (and therefore selects it); pressing
 *    anywhere else is a plain tap.
 *  - **Drag** — press on one of the player's own pieces, move, and release.
 *    The piece follows the pointer and is dropped on the square under the
 *    pointer when it is released.
 *
 * The drag threshold is deliberately small: a piece that has been picked up
 * has already been selected, so a small wobble should not cancel the
 * selection.
 */

import type Phaser from 'phaser';

import type { Square } from '@jevs-gambit/contracts';

/** How far the pointer must travel, in board pixels, before a drag starts. */
export const DRAG_THRESHOLD = 6;

/** What the input handler needs from the board. */
export interface BoardInputHost {
  /** The Phaser scene the input belongs to. */
  readonly phaser: Phaser.Scene;
  /** The square under a board-space point, or `null` when there is none. */
  squareAt(x: number, y: number): Square | null;
  /** Whether the square holds a piece the player is allowed to pick up. */
  canPickUp(square: Square): boolean;
  /** The player pressed on one of their own pieces. */
  onPickUp(square: Square): void;
  /** The pointer moved while a piece was being dragged. */
  onDragMove(square: Square | null, pointerX: number, pointerY: number): void;
  /** The player released a dragged piece over a square (or nowhere). */
  onDrop(from: Square, to: Square | null): void;
  /** The player tapped a square that is not one of their own pieces. */
  onTap(square: Square): void;
}

/**
 * Turns raw pointer events into board gestures.
 */
export class BoardInput {
  readonly #host: BoardInputHost;
  #enabled = true;
  #pointerIsDown = false;
  #pickedUp: Square | null = null;
  #dragging = false;
  #startX = 0;
  #startY = 0;

  constructor(host: BoardInputHost) {
    this.#host = host;
    const scene = host.phaser;
    scene.input.on('pointerdown', this.#handlePointerDown, this);
    scene.input.on('pointermove', this.#handlePointerMove, this);
    scene.input.on('pointerup', this.#handlePointerUp, this);
    scene.input.on('pointerupoutside', this.#handlePointerUp, this);
  }

  /** Turn the gestures on or off. Turning them off cancels any drag. */
  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    if (!enabled) {
      this.#cancelGesture();
    }
  }

  /** Whether gestures are currently accepted. */
  get enabled(): boolean {
    return this.#enabled;
  }

  /**
   * Stop listening to the pointer.
   *
   * The scene is shut down when the game is torn down, and the listeners
   * have to go with it: a scene that is started again must not find two
   * handlers answering the same gesture.
   */
  destroy(): void {
    const scene = this.#host.phaser;
    scene.input.off('pointerdown', this.#handlePointerDown, this);
    scene.input.off('pointermove', this.#handlePointerMove, this);
    scene.input.off('pointerup', this.#handlePointerUp, this);
    scene.input.off('pointerupoutside', this.#handlePointerUp, this);
    this.#cancelGesture();
  }

  #handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (!this.#enabled) {
      return;
    }
    this.#pointerIsDown = true;
    this.#dragging = false;
    this.#pickedUp = null;
    this.#startX = pointer.x;
    this.#startY = pointer.y;

    const square = this.#host.squareAt(pointer.x, pointer.y);
    if (square !== null && this.#host.canPickUp(square)) {
      this.#pickedUp = square;
      this.#host.onPickUp(square);
    }
  }

  #handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (!this.#pointerIsDown || this.#pickedUp === null) {
      return;
    }
    const travel = Math.abs(pointer.x - this.#startX) + Math.abs(pointer.y - this.#startY);
    if (!this.#dragging && travel > DRAG_THRESHOLD) {
      this.#dragging = true;
    }
    if (!this.#dragging) {
      return;
    }
    const square = this.#host.squareAt(pointer.x, pointer.y);
    this.#host.onDragMove(square, pointer.x, pointer.y);
  }

  #handlePointerUp(pointer: Phaser.Input.Pointer): void {
    if (!this.#pointerIsDown) {
      return;
    }
    this.#pointerIsDown = false;
    const pickedUp = this.#pickedUp;
    const dragging = this.#dragging;
    this.#pickedUp = null;
    this.#dragging = false;

    const square = this.#host.squareAt(pointer.x, pointer.y);

    if (pickedUp !== null && dragging) {
      this.#host.onDrop(pickedUp, square);
      return;
    }

    if (pickedUp !== null) {
      // The piece was picked up and released without moving: the pick-up
      // already selected it, so there is nothing more to report.
      return;
    }

    if (square !== null) {
      this.#host.onTap(square);
    }
  }

  #cancelGesture(): void {
    this.#pointerIsDown = false;
    this.#pickedUp = null;
    this.#dragging = false;
  }
}
