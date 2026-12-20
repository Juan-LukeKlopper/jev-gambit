/**
 * How much the interface is allowed to move.
 *
 * A player who has asked their system for less motion still has to be able
 * to play: the board must show the same position, and the move must still
 * be reported, but the pieces must not sail across the board.
 *
 * The preference is read from the browser and then watched, so a player who
 * changes it half way through a game gets the new behaviour at once. The
 * watcher is released when nobody is listening any more, which is what
 * keeps a long-lived page from accumulating listeners.
 */

/** What the interface is allowed to do. */
export type MotionPreference = 'full' | 'reduced';

/** The media query that asks whether less motion has been asked for. */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * The part of a media query list the detector uses.
 *
 * The shape is deliberately smaller than the browser's own, so that the
 * detector can be exercised without a browser.
 */
export interface MediaQueryListLike {
  /** Whether the query matches right now. */
  readonly matches: boolean;
  /** Listen for changes, where the browser supports it. */
  addEventListener?(type: 'change', listener: (event: { readonly matches: boolean }) => void): void;
  /** Stop listening for changes, where the browser supports it. */
  removeEventListener?(
    type: 'change',
    listener: (event: { readonly matches: boolean }) => void,
  ): void;
  /** Listen for changes, in the older style. */
  addListener?(listener: (event: { readonly matches: boolean }) => void): void;
  /** Stop listening for changes, in the older style. */
  removeListener?(listener: (event: { readonly matches: boolean }) => void): void;
}

/** The part of the window the detector uses. */
export interface MotionHost {
  matchMedia(query: string): MediaQueryListLike;
}

/** Where the preference comes from, and how to hear about it changing. */
export interface MotionSource {
  /** The preference as it stands. */
  readonly current: MotionPreference;
  /**
   * Listen for changes.
   *
   * The returned function stops the listening and releases whatever the
   * browser was holding on the detector's behalf.
   */
  subscribe(listener: (preference: MotionPreference) => void): () => void;
}

/**
 * The duration an animation should take.
 *
 * With less motion asked for there is no animation at all: the duration is
 * zero, and the board puts the piece where it belongs straight away.
 */
export function motionDuration(preferred: number, reduced: boolean): number {
  return reduced ? 0 : preferred;
}

/**
 * Watch the browser's motion preference.
 *
 * The listener is attached when the first subscriber arrives and detached
 * when the last one leaves, so an idle board holds nothing.
 */
class MediaMotionSource implements MotionSource {
  readonly #query: MediaQueryListLike;
  readonly #listeners = new Set<(preference: MotionPreference) => void>();
  #current: MotionPreference;
  #detach: (() => void) | null = null;

  constructor(query: MediaQueryListLike) {
    this.#query = query;
    this.#current = query.matches ? 'reduced' : 'full';
  }

  get current(): MotionPreference {
    return this.#current;
  }

  subscribe(listener: (preference: MotionPreference) => void): () => void {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) {
      this.#attach();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#detach?.();
        this.#detach = null;
      }
    };
  }

  #attach(): void {
    const query = this.#query;
    const onChange = (event: { readonly matches: boolean }): void => {
      const next: MotionPreference = event.matches ? 'reduced' : 'full';
      if (next === this.#current) {
        return;
      }
      this.#current = next;
      for (const listener of [...this.#listeners]) {
        listener(next);
      }
    };

    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      this.#detach = () => {
        query.removeEventListener?.('change', onChange);
      };
      return;
    }
    if (typeof query.addListener === 'function') {
      query.addListener(onChange);
      this.#detach = () => {
        query.removeListener?.(onChange);
      };
    }
  }
}

/** A preference that never changes, for when there is no browser to ask. */
class FixedMotionSource implements MotionSource {
  readonly current: MotionPreference;

  constructor(preference: MotionPreference) {
    this.current = preference;
  }

  subscribe(): () => void {
    return () => {
      // Nothing is being listened to, so there is nothing to release.
    };
  }
}

/** The browser's window, when there is one. */
function browserHost(): MotionHost | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  if (typeof window.matchMedia !== 'function') {
    return undefined;
  }
  return {
    matchMedia: (query: string) => window.matchMedia(query),
  };
}

/**
 * Find out how much motion the player has asked for.
 *
 * Outside a browser - in the tests, or on a server - the answer is that
 * everything may move.
 */
export function detectMotionPreference(host?: MotionHost): MotionSource {
  const target = host ?? browserHost();
  if (target === undefined) {
    return new FixedMotionSource('full');
  }
  return new MediaMotionSource(target.matchMedia(REDUCED_MOTION_QUERY));
}
