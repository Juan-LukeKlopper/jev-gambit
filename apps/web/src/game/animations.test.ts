/**
 * The tween helpers.
 *
 * The helpers do not need a browser to be checked: what matters is that a
 * movement puts the piece where it was going, that it can be finished
 * early, and that a movement with no time to run does not start a tween at
 * all — which is what less motion means.
 */

import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';

import { CAPTURE_DURATION, MOVE_DURATION, fadeOutAndDestroy, moveTo } from './animations.js';
import type { Fadeable, Movable } from './animations.js';

/** The shape of the configuration the helpers hand to the tween manager. */
interface TweenConfig {
  readonly targets: { setPosition(x: number, y: number): unknown };
  readonly x: number;
  readonly y: number;
  readonly duration: number;
  readonly onComplete?: () => void;
  readonly onStop?: () => void;
}

/** A tween that only knows how to finish and how to stop. */
class FakeTween {
  stopped = false;
  completed = false;

  constructor(readonly config: TweenConfig) {}

  isDestroyed(): boolean {
    return false;
  }

  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.config.onStop?.();
  }

  complete(): void {
    if (this.completed) {
      return;
    }
    this.completed = true;
    this.config.targets.setPosition(this.config.x, this.config.y);
    this.config.onComplete?.();
  }
}

/** A scene that records the tweens it is asked for. */
class FakeScene {
  readonly added: FakeTween[] = [];

  readonly tweens = {
    add: (config: TweenConfig): FakeTween => {
      const tween = new FakeTween(config);
      this.added.push(tween);
      return tween;
    },
  };
}

/** A game object that remembers where it has been put. */
class FakeTarget {
  isDestroyed = false;
  destroyed = false;
  x = 0;
  y = 0;
  alpha = 1;
  scale = 1;

  setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }

  setAlpha(alpha: number): this {
    this.alpha = alpha;
    return this;
  }

  setScale(scale: number): this {
    this.scale = scale;
    return this;
  }

  destroy(): void {
    this.destroyed = true;
    this.isDestroyed = true;
  }
}

function asScene(scene: FakeScene): Phaser.Scene {
  return scene as unknown as Phaser.Scene;
}

function asMovable(target: FakeTarget): Movable {
  return target as unknown as Movable;
}

function asFadeable(target: FakeTarget): Fadeable {
  return target as unknown as Fadeable;
}

describe('moveTo', () => {
  it('puts the piece where it was going', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = moveTo(asScene(scene), asMovable(target), 120, 240, MOVE_DURATION);
    scene.added[0]?.complete();
    await movement.done;

    expect(target.x).toBe(120);
    expect(target.y).toBe(240);
  });

  it('starts a tween of the length it was asked for', () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    moveTo(asScene(scene), asMovable(target), 10, 20, MOVE_DURATION);

    expect(scene.added).toHaveLength(1);
    expect(scene.added[0]?.config.duration).toBe(MOVE_DURATION);
  });

  it('does not start a tween at all when there is no time to run', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = moveTo(asScene(scene), asMovable(target), 10, 20, 0);
    await movement.done;

    expect(scene.added).toHaveLength(0);
    expect(target.x).toBe(10);
    expect(target.y).toBe(20);
  });

  it('puts the piece where it was going when it is finished early', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = moveTo(asScene(scene), asMovable(target), 10, 20, MOVE_DURATION);
    movement.finish();
    await movement.done;

    expect(target.x).toBe(10);
    expect(target.y).toBe(20);
    expect(scene.added[0]?.stopped).toBe(true);
  });

  it('leaves the piece where it is when it is stopped', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = moveTo(asScene(scene), asMovable(target), 10, 20, MOVE_DURATION);
    movement.cancel();
    await movement.done;

    expect(target.x).toBe(0);
    expect(target.y).toBe(0);
  });
});

describe('fadeOutAndDestroy', () => {
  it('destroys the piece when the fade ends', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = fadeOutAndDestroy(asScene(scene), asFadeable(target), CAPTURE_DURATION);
    expect(target.destroyed).toBe(false);

    movement.finish();
    await movement.done;

    expect(target.destroyed).toBe(true);
  });

  it('destroys the piece at once when there is no time to fade', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = fadeOutAndDestroy(asScene(scene), asFadeable(target), 0);
    await movement.done;

    expect(scene.added).toHaveLength(0);
    expect(target.destroyed).toBe(true);
  });
});
