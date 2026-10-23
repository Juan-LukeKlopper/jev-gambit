/**
 * A fixed ring of work items.
 *
 * The concurrency scenarios need eight *separate* work items — eight
 * positions, eight games, eight keyrings — because a workload that reuses one
 * object would measure the cache of that object rather than the work.
 *
 * The ring hands the items out one at a time, so that the eight operations
 * of a wave each touch a different item, and it can be rewound between
 * waves.
 */

/** A ring of work items, handed out one at a time. */
export class WorkRing<T> {
  readonly #items: readonly T[];
  #slot = 0;

  constructor(items: readonly T[]) {
    if (items.length === 0) {
      throw new Error('a work ring needs at least one item');
    }
    this.#items = items;
  }

  /** How many items the ring holds. */
  get size(): number {
    return this.#items.length;
  }

  /** The next item in the ring. */
  next(): T {
    const item = this.#items[this.#slot % this.#items.length];
    if (item === undefined) {
      throw new Error('the work ring is empty');
    }
    this.#slot += 1;
    return item;
  }

  /** Rewinds the ring, so that the next wave starts at the first item. */
  reset(): void {
    this.#slot = 0;
  }
}
