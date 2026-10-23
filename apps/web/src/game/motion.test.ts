/**
 * How much the interface is allowed to move.
 */

import { describe, expect, it } from 'vitest';

import { REDUCED_MOTION_QUERY, detectMotionPreference, motionDuration } from './motion.js';
import type { MediaQueryListLike, MotionHost, MotionPreference } from './motion.js';

/** A media query list that can be changed by hand. */
class FakeQuery implements MediaQueryListLike {
  matches: boolean;
  readonly listeners = new Set<(event: { readonly matches: boolean }) => void>();

  constructor(matches: boolean) {
    this.matches = matches;
  }

  addEventListener(
    _type: 'change',
    listener: (event: { readonly matches: boolean }) => void,
  ): void {
    this.listeners.add(listener);
  }

  removeEventListener(
    _type: 'change',
    listener: (event: { readonly matches: boolean }) => void,
  ): void {
    this.listeners.delete(listener);
  }

  /** Pretend the player changed the setting. */
  change(matches: boolean): void {
    this.matches = matches;
    for (const listener of [...this.listeners]) {
      listener({ matches });
    }
  }
}

/** A window that answers one media query. */
class FakeHost implements MotionHost {
  readonly queries: string[] = [];

  constructor(private readonly query: FakeQuery) {}

  matchMedia(query: string): MediaQueryListLike {
    this.queries.push(query);
    return this.query;
  }
}

describe('detectMotionPreference', () => {
  it('asks the browser whether less motion has been asked for', () => {
    const query = new FakeQuery(false);
    const host = new FakeHost(query);

    const source = detectMotionPreference(host);

    expect(host.queries).toEqual([REDUCED_MOTION_QUERY]);
    expect(source.current).toBe('full');
  });

  it('reports less motion when the browser says so', () => {
    const source = detectMotionPreference(new FakeHost(new FakeQuery(true)));

    expect(source.current).toBe('reduced');
  });

  it('reports that everything may move when there is no browser to ask', () => {
    const source = detectMotionPreference(undefined);

    expect(source.current).toBe('full');
  });
});

describe('the motion preference changing', () => {
  it('tells the listeners when the player changes the setting', () => {
    const query = new FakeQuery(false);
    const source = detectMotionPreference(new FakeHost(query));
    const seen: MotionPreference[] = [];
    source.subscribe((preference) => seen.push(preference));

    query.change(true);

    expect(seen).toEqual(['reduced']);
    expect(source.current).toBe('reduced');
  });

  it('does not repeat a setting that has not changed', () => {
    const query = new FakeQuery(false);
    const source = detectMotionPreference(new FakeHost(query));
    const seen: MotionPreference[] = [];
    source.subscribe((preference) => seen.push(preference));

    query.change(false);

    expect(seen).toEqual([]);
  });

  it('lets go of the browser when nobody is listening', () => {
    const query = new FakeQuery(false);
    const source = detectMotionPreference(new FakeHost(query));

    const stop = source.subscribe(() => {
      // Nothing to do.
    });
    expect(query.listeners.size).toBe(1);

    stop();

    expect(query.listeners.size).toBe(0);
  });

  it('keeps listening for as long as one listener is left', () => {
    const query = new FakeQuery(false);
    const source = detectMotionPreference(new FakeHost(query));
    const seen: MotionPreference[] = [];

    const stopFirst = source.subscribe(() => {
      // Nothing to do.
    });
    source.subscribe((preference) => seen.push(preference));
    stopFirst();

    query.change(true);

    expect(seen).toEqual(['reduced']);
    expect(query.listeners.size).toBe(1);
  });
});

describe('motionDuration', () => {
  it('is the length of the movement when motion is allowed', () => {
    expect(motionDuration(190, false)).toBe(190);
  });

  it('is nothing at all when less motion has been asked for', () => {
    expect(motionDuration(190, true)).toBe(0);
  });
});
