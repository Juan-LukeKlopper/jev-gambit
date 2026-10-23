/**
 * Tween helpers.
 *
 * Every animation the board performs goes through here, so the timings stay
 * consistent and every movement resolves its promise when it finishes. That
 * matters: the interface must not report a move as played before the piece
 * has arrived.
 *
 * A movement can also be finished at once. That is what happens when the
 * player asks for less motion half way through a move: the piece jumps to
 * where it was going and the move is over.
 */

import type Phaser from 'phaser';

/** How long a piece takes to travel between two squares, in milliseconds. */
export const MOVE_DURATION = 190;
/** How long a captured piece takes to fade out, in milliseconds. */
export const CAPTURE_DURATION = 140;

/** A game object that can be moved about. */
export type Movable = Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Transform;

/** A game object that can be faded away and destroyed. */
export type Fadeable = Movable & Phaser.GameObjects.Components.AlphaSingle;

/**
 * A movement in progress.
 *
 * The promise settles when the movement has finished, or when it has been
 * stopped, so nothing is left waiting for an animation that will never
 * end.
 */
export interface Movement {
  /** Settles when the movement has finished or been stopped. */
  readonly done: Promise<void>;
  /** Put the target where it was going and stop the movement now. */
  finish(): void;
  /** Stop the movement where it is. */
  cancel(): void;
}

/** A movement that has already finished. */
function settled(): Movement {
  return {
    done: Promise.resolve(),
    finish: () => {
      // There is nothing left to finish.
    },
    cancel: () => {
      // There is nothing left to stop.
    },
  };
}

/** A promise and the means to settle it. */
function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: () => void = () => {
    // Replaced as soon as the promise is made.
  };
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * Move a game object to a point.
 *
 * A movement of no length is not a movement at all: the object is put
 * where it was going and the promise is already settled. That is how less
 * motion is honoured without waiting for a frame.
 */
export function moveTo(
  scene: Phaser.Scene,
  target: Movable,
  x: number,
  y: number,
  duration: number = MOVE_DURATION,
): Movement {
  if (target.isDestroyed) {
    return settled();
  }
  if (duration <= 0) {
    target.setPosition(x, y);
    return settled();
  }

  const { promise, resolve } = deferred();
  const tween = scene.tweens.add({
    targets: target,
    x,
    y,
    duration,
    ease: 'Cubic.easeInOut',
    onComplete: resolve,
    onStop: resolve,
  });

  return {
    done: promise,
    finish: () => {
      if (tween.isDestroyed()) {
        return;
      }
      target.setPosition(x, y);
      tween.stop();
    },
    cancel: () => {
      if (tween.isDestroyed()) {
        return;
      }
      tween.stop();
    },
  };
}

/** Fade a game object out and destroy it. */
export function fadeOutAndDestroy(
  scene: Phaser.Scene,
  target: Fadeable,
  duration: number = CAPTURE_DURATION,
): Movement {
  if (target.isDestroyed) {
    return settled();
  }
  if (duration <= 0) {
    target.destroy();
    return settled();
  }

  const { promise, resolve } = deferred();
  const tween = scene.tweens.add({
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

  return {
    done: promise,
    finish: () => {
      if (tween.isDestroyed()) {
        return;
      }
      tween.stop();
    },
    cancel: () => {
      if (tween.isDestroyed()) {
        return;
      }
      tween.stop();
    },
  };
}
