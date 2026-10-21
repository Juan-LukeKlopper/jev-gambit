/**
 * Tween helpers.
 *
 * Every animation the board performs goes through here, so the timings stay
 * consistent and every tween resolves its promise when it finishes. That
 * matters: the interface must not report a move as played before the piece
 * has arrived.
 */

import type Phaser from 'phaser';

/** How long a piece takes to travel between two squares, in milliseconds. */
export const MOVE_DURATION = 190;
/** How long a captured piece takes to fade out, in milliseconds. */
export const CAPTURE_DURATION = 140;

/**
 * Move a game object to a point.
 *
 * The promise settles when the tween completes, or immediately if the tween
 * cannot run (the target was destroyed, for instance).
 */
export function moveTo(
  scene: Phaser.Scene,
  target: Phaser.GameObjects.GameObject,
  x: number,
  y: number,
  duration: number = MOVE_DURATION,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (target.isDestroyed) {
      resolve();
      return;
    }
    scene.tweens.add({
      targets: target,
      x,
      y,
      duration,
      ease: 'Cubic.easeInOut',
      onComplete: () => {
        resolve();
      },
      onStop: () => {
        resolve();
      },
    });
  });
}

/** Fade a game object out and destroy it. */
export function fadeOutAndDestroy(
  scene: Phaser.Scene,
  target: Phaser.GameObjects.GameObject,
  duration: number = CAPTURE_DURATION,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (target.isDestroyed) {
      resolve();
      return;
    }
    scene.tweens.add({
      targets: target,
      alpha: 0,
      scale: 0.7,
      duration,
      ease: 'Quad.easeIn',
      onComplete: () => {
        target.destroy();
        resolve();
      },
      onStop: () => {
        target.destroy();
        resolve();
      },
    });
  });
}
