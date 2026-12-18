/**
 * The win-screen particle system, checked on Node with a recording canvas
 * context and a manually stepped frame queue.
 */

import { describe, expect, it } from 'vitest';

import { WinParticles } from './win-particles.js';
import type { ParticleFrameHost } from './win-particles.js';

/** A tiny 2D context that records what was drawn. */
class RecordingContext {
  globalAlpha = 1;
  fillStyle: string | CanvasGradient | CanvasPattern = '#000';
  font = '';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  readonly calls: string[] = [];
  readonly transforms: number[][] = [];
  readonly clears: number[][] = [];
  readonly fillRects: number[][] = [];
  readonly arcs: number[][] = [];
  readonly texts: string[] = [];
  saves = 0;
  restores = 0;

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.transforms.push([a, b, c, d, e, f]);
  }
  clearRect(x: number, y: number, width: number, height: number): void {
    this.calls.push('clearRect');
    this.clears.push([x, y, width, height]);
  }
  save(): void {
    this.calls.push('save');
    this.saves += 1;
  }
  restore(): void {
    this.calls.push('restore');
    this.restores += 1;
  }
  translate(x: number, y: number): void {
    this.calls.push(`translate ${x} ${y}`);
  }
  rotate(angle: number): void {
    this.calls.push(`rotate ${angle}`);
  }
  fillRect(x: number, y: number, width: number, height: number): void {
    this.calls.push('fillRect');
    this.fillRects.push([x, y, width, height]);
  }
  beginPath(): void {
    this.calls.push('beginPath');
  }
  arc(x: number, y: number, radius: number, start: number, end: number): void {
    this.calls.push('arc');
    this.arcs.push([x, y, radius, start, end]);
  }
  fill(): void {
    this.calls.push('fill');
  }
  fillText(text: string, _x: number, _y: number): void {
    this.calls.push('fillText');
    this.texts.push(text);
  }
}

/** A manually stepped requestAnimationFrame queue. */
class FrameQueue implements ParticleFrameHost {
  readonly pending = new Map<number, (time: number) => void>();
  readonly canceled: number[] = [];
  #next = 1;

  requestAnimationFrame(callback: (time: number) => void): number {
    const handle = this.#next;
    this.#next += 1;
    this.pending.set(handle, callback);
    return handle;
  }

  cancelAnimationFrame(handle: number): void {
    this.canceled.push(handle);
    this.pending.delete(handle);
  }

  step(time: number): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    for (const callback of callbacks) {
      callback(time);
    }
  }

  run(from: number, to: number, step: number): void {
    for (let time = from; time <= to; time += step) {
      this.step(time);
    }
  }
}

function asContext(context: RecordingContext): CanvasRenderingContext2D {
  return context as unknown as CanvasRenderingContext2D;
}

describe('WinParticles', () => {
  it('animates a win with confetti, chess glyphs and gold sparks, then stops on its own', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: () => 0.42,
    });

    particles.start('win', 1024, 768, 1);

    expect(particles.running).toBe(true);
    expect(particles.particleCount).toBeGreaterThan(100);
    expect(frames.pending.size).toBe(1);

    frames.run(0, 6000, 16);

    expect(context.fillRects.length).toBeGreaterThan(0);
    expect(context.texts.length).toBeGreaterThan(0);
    expect(context.arcs.length).toBeGreaterThan(0);
    expect(context.clears.length).toBeGreaterThan(0);
    expect(particles.running).toBe(false);
    expect(frames.pending.size).toBe(0);
    expect(particles.particleCount).toBe(0);
  });

  it('uses a smaller burst on a narrow phone screen', () => {
    const desktop = new WinParticles({
      context: asContext(new RecordingContext()),
      host: new FrameQueue(),
      random: () => 0.5,
    });
    const phone = new WinParticles({
      context: asContext(new RecordingContext()),
      host: new FrameQueue(),
      random: () => 0.5,
    });

    desktop.start('win', 1024, 900);
    phone.start('win', 390, 844);

    expect(phone.particleCount).toBeGreaterThan(0);
    expect(phone.particleCount).toBeLessThan(desktop.particleCount);
    desktop.stop();
    phone.stop();
  });

  it('gives a draw a small restrained burst without sparks or glyphs', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: () => 0.25,
    });

    particles.start('draw', 390, 844);
    expect(particles.particleCount).toBeGreaterThan(0);
    expect(particles.particleCount).toBeLessThan(30);
    frames.run(0, 3000, 16);

    expect(context.fillRects.length).toBeGreaterThan(0);
    expect(context.texts).toHaveLength(0);
    expect(context.arcs).toHaveLength(0);
    expect(particles.running).toBe(false);
    expect(frames.pending.size).toBe(0);
  });

  it('draws nothing and schedules no frame for a loss', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: Math.random,
    });

    particles.start('loss', 1024, 768);

    expect(particles.running).toBe(false);
    expect(particles.particleCount).toBe(0);
    expect(frames.pending.size).toBe(0);
    expect(context.fillRects).toHaveLength(0);
    expect(context.texts).toHaveLength(0);
  });

  it('cancels a pending frame when stopped and clears the canvas', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: () => 0.5,
    });

    particles.start('win', 640, 480);
    const handle = [...frames.pending.keys()][0];
    expect(handle).toBeDefined();

    particles.stop();

    expect(particles.running).toBe(false);
    expect(frames.pending.size).toBe(0);
    expect(frames.canceled).toContain(handle);
    expect(context.clears.length).toBeGreaterThan(0);
  });

  it('restarts cleanly, cancelling the previous loop', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: () => 0.5,
    });

    particles.start('win', 640, 480);
    const firstHandle = [...frames.pending.keys()][0];
    particles.start('draw', 640, 480);

    expect(particles.running).toBe(true);
    expect(frames.canceled).toContain(firstHandle);
    expect(frames.pending.size).toBe(1);
    particles.stop();
  });

  it('applies the DPR transform and honours resized dimensions', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
      random: () => 0.5,
    });

    particles.start('draw', 390, 844, 2);
    frames.step(0);

    expect(context.transforms[0]).toEqual([2, 0, 0, 2, 0, 0]);
    expect(context.clears[0]).toEqual([0, 0, 390, 844]);

    particles.resize(800, 600, 1.5);
    frames.step(16);
    expect(context.transforms.at(-1)).toEqual([1.5, 0, 0, 1.5, 0, 0]);
    expect(context.clears.at(-1)).toEqual([0, 0, 800, 600]);
    particles.stop();
  });

  it('does nothing without a 2D context', () => {
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: null,
      host: frames,
      random: () => 0.5,
    });

    particles.start('win', 640, 480);

    expect(particles.running).toBe(false);
    expect(frames.pending.size).toBe(0);
    expect(particles.particleCount).toBe(0);
  });

  it('stopping when idle is harmless', () => {
    const context = new RecordingContext();
    const frames = new FrameQueue();
    const particles = new WinParticles({
      context: asContext(context),
      host: frames,
    });

    expect(() => {
      particles.stop();
    }).not.toThrow();
    expect(particles.running).toBe(false);
    expect(frames.canceled).toHaveLength(0);
  });
});
