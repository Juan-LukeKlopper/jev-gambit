/**
 * The tween helpers.
 *
 * The helpers do not need a browser to be checked: what matters is that a
 * movement puts the piece where it was going, that a capture topples and
 * falls under a gravity-style ease before it is destroyed, that a movement
 * can be finished early, and that a movement with no time to run does not
 * start a tween at all — which is what less motion means.
 */

import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';

import {
  CAPTURE_DRIFT,
  CAPTURE_DURATION,
  CAPTURE_FALL_DISTANCE,
  CAPTURE_SCALE,
  CAPTURE_SPIN,
  MOVE_DURATION,
  fadeOutAndDestroy,
  moveTo,
  toppleAndDestroy,
} from './animations.js';
import type { Fadeable, Movable, Toppleable } from './animations.js';

/** The shape of the configuration the helpers hand to the tween manager. */
interface TweenConfig {
  readonly targets: { setPosition(x: number, y: number): unknown };
  readonly x?: number;
  readonly y?: number;
  readonly rotation?: number;
  readonly scale?: number;
  readonly alpha?: number;
  readonly duration: number;
  readonly ease?: string;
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
    const target = this.config.targets;
    if (typeof this.config.x === 'number' && typeof this.config.y === 'number') {
      target.setPosition(this.config.x, this.config.y);
    }
    if (target instanceof FakeTarget) {
      if (typeof this.config.rotation === 'number') {
        target.rotation = this.config.rotation;
      }
      if (typeof this.config.scale === 'number') {
        target.scale = this.config.scale;
      }
      if (typeof this.config.alpha === 'number') {
        target.alpha = this.config.alpha;
      }
    }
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
  rotation = 0;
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

function asToppleable(target: FakeTarget): Toppleable {
  return target as unknown as Toppleable;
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

describe('toppleAndDestroy', () => {
  it('tilts, falls under gravity and destroys the captured piece', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();
    target.x = 100;
    target.y = 200;
    target.rotation = 0.2;

    const movement = toppleAndDestroy(asScene(scene), asToppleable(target), CAPTURE_DURATION, 1);
    expect(target.destroyed).toBe(false);
    expect(scene.added).toHaveLength(1);

    const config = scene.added[0]?.config;
    expect(config?.duration).toBe(CAPTURE_DURATION);
    expect(config?.x).toBe(100 + CAPTURE_DRIFT);
    expect(config?.y).toBe(200 + CAPTURE_FALL_DISTANCE);
    expect(config?.rotation).toBeCloseTo(0.2 + CAPTURE_SPIN);
    expect(config?.scale).toBe(CAPTURE_SCALE);
    expect(config?.alpha).toBe(0);
    expect(config?.ease).toContain('easeIn');

    scene.added[0]?.complete();
    await movement.done;

    expect(target.destroyed).toBe(true);
    expect(target.y).toBe(200 + CAPTURE_FALL_DISTANCE);
    expect(target.rotation).toBeCloseTo(0.2 + CAPTURE_SPIN);
    expect(target.scale).toBe(CAPTURE_SCALE);
    expect(target.alpha).toBe(0);
  });

  it('topples the other way when the direction is negative', () => {
    const scene = new FakeScene();
    const target = new FakeTarget();
    target.x = 300;
    target.y = 400;
    target.rotation = -0.1;

    toppleAndDestroy(asScene(scene), asToppleable(target), CAPTURE_DURATION, -1);
    const config = scene.added[0]?.config;

    expect(config?.x).toBe(300 - CAPTURE_DRIFT);
    expect(config?.y).toBe(400 + CAPTURE_FALL_DISTANCE);
    expect(config?.rotation).toBeCloseTo(-0.1 - CAPTURE_SPIN);
  });

  it('destroys the piece at once when finishing or cancelling early', async () => {
    for (const stop of ['finish', 'cancel'] as const) {
      const scene = new FakeScene();
      const target = new FakeTarget();

      const movement = toppleAndDestroy(asScene(scene), asToppleable(target), CAPTURE_DURATION);
      if (stop === 'finish') {
        movement.finish();
      } else {
        movement.cancel();
      }
      await movement.done;

      expect(target.destroyed).toBe(true);
      expect(scene.added[0]?.stopped).toBe(true);
    }
  });

  it('destroys the piece at once when there is no time to animate', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();

    const movement = toppleAndDestroy(asScene(scene), asToppleable(target), 0);
    await movement.done;

    expect(scene.added).toHaveLength(0);
    expect(target.destroyed).toBe(true);
  });

  it('does nothing to a piece that is already destroyed', async () => {
    const scene = new FakeScene();
    const target = new FakeTarget();
    target.destroy();

    const movement = toppleAndDestroy(asScene(scene), asToppleable(target), CAPTURE_DURATION);
    await movement.done;

    expect(scene.added).toHaveLength(0);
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
