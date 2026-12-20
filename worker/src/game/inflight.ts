/**
 * The in-flight result registry, namespaced by game identity.
 *
 * Two identical requests can arrive at the same moment. The Durable Object's
 * input gate is **not** held while a request is waiting on the provider, so
 * the second request really does arrive while the first is still running. It
 * must not start a second provider call, and it should still be answered with
 * the same result the first one will produce - not with a bare "try again".
 *
 * The first request publishes its outcome into this registry before it
 * reserves anything, so a duplicate can find it and wait for it.
 *
 * ## Why the registry is namespaced by game
 *
 * The registry used to be a module-scope map keyed by the idempotency record
 * key (`branch:clientKey`) alone. Several Durable Object instances - one per
 * game - share a single isolate, so two games that both played branch `main`
 * with the same client-supplied key collided: one game could wait on, and be
 * handed, the *other game's* response body, and one game's cleanup could
 * delete the pending entry of another. The key therefore now names the game,
 * the branch and the record key, and the entry itself carries the game id, so
 * a request can only ever join - and only ever resolve - its own game's
 * publication.
 *
 * ## Identity-checked cleanup
 *
 * The creating request removes **its own entry** and only if it is still the
 * entry mapped at the key: an entry that a later duplicate of the same game
 * publishes must never be deleted by a older, slower request. Cleanup also
 * settles any waiter that has not received a body with `null` (the callers
 * answer a `null` wait with a conflict), so a wait can never outlive the
 * request that created it.
 *
 * The map is one per {@link GameSessionContext}; constructing it per instance
 * makes the namespacing redundant for the common case, and the namespacing
 * makes it safe to share one instance with several games anyway (as the test
 * harnesses do).
 */

/** Identifies one in-flight request within one registry. */
export interface InFlightKey {
  /** The game the request acts on. */
  readonly gameId: string;
  /** The branch the request acts on. */
  readonly branchId: string;
  /** The idempotency record key (`branch:clientKey`), as the game state keeps it. */
  readonly recordKey: string;
}

/** The result a waiter observes. */
export type InFlightResult = string | null;

/**
 * The result of joining the registry for one request.
 *
 * - `created` - this request opened the entry, and with it the right to
 *   publish the outcome (`publish`) and to clean up (`release`);
 * - `joined` - an identical request of the *same* game is already running;
 *   the caller may only read its result. It must not publish and must not
 *   release.
 */
export type InFlightJoin =
  | { readonly kind: 'created'; readonly publication: OwnedInFlightResult }
  | { readonly kind: 'joined'; readonly publication: JoinedInFlightResult };

/**
 * The publication a request owns once it created the registry entry.
 *
 * `publish` may be called once usefully - a later call changes nothing,
 * because the result promise has already settled. `release` is idempotent and
 * safe to call whether or not the request ever published.
 */
export interface OwnedInFlightResult {
  /** Settles when the outcome is published, or when the request is released without publishing. */
  readonly result: Promise<InFlightResult>;
  /** Publishes the response body this request produced. */
  publish(body: InFlightResult): void;
  /** Removes the entry (only the caller's own) and settles any unwritten wait with `null`. */
  release(): void;
}

/** The publication a duplicate reads: read-only by construction. */
export interface JoinedInFlightResult {
  readonly result: Promise<InFlightResult>;
}

/** How long a duplicate waits for the first request's outcome before giving up. */
export const DEFAULT_INFLIGHT_AWAIT_MS = 15_000;

/** Separates the key parts. The NUL byte cannot appear in a game id, and the record key's own separators stay inside their part. */
const KEY_SEPARATOR = '\u0000';

/** The registry's key for one request. */
function registryKeyFor(key: InFlightKey): string {
  return `${key.gameId}${KEY_SEPARATOR}${key.branchId}${KEY_SEPARATOR}${key.recordKey}`;
}

/** One entry in the map: the game it belongs to, and its publication. */
interface InFlightEntry {
  readonly gameId: string;
  readonly registryKey: string;
  readonly result: Promise<InFlightResult>;
  readonly publish: (body: InFlightResult) => void;
  readonly release: () => void;
}

/**
 * The registry itself.
 *
 * One instance per Durable Object context; see the module documentation for
 * the namespacing rules and the cleanup contract.
 */
export class InFlightResults {
  readonly #entries = new Map<string, InFlightEntry>();

  /**
   * Joins the registry for one request.
   *
   * When an entry already exists for this game's key the caller joins it and
   * must not publish; otherwise the caller creates an entry and becomes its
   * only publisher. Two games can never be joined together because the key is
   * namespaced by game id, and the entry carries the game id on top of that.
   */
  join(key: InFlightKey): InFlightJoin {
    const registryKey = registryKeyFor(key);
    const existing = this.#entries.get(registryKey);
    if (existing !== undefined) {
      return { kind: 'joined', publication: { result: existing.result } };
    }

    let settle: (body: InFlightResult) => void = () => undefined;
    const result = new Promise<InFlightResult>((resolve) => {
      settle = resolve;
    });

    let published = false;
    let released = false;
    const publish = (body: InFlightResult): void => {
      if (published) {
        return;
      }
      published = true;
      settle(body);
    };

    // `entry` is referenced by its own `release` closure: the delete is
    // identity-checked, so cleanup can never remove an entry that this request
    // did not itself create. With the game-namespaced key a cross-game
    // collision is already impossible; the identity check stops a stale
    // publication of the *same* game from clearing a later duplicate's entry.
    const entry: InFlightEntry = {
      gameId: key.gameId,
      registryKey,
      result,
      publish,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        if (this.#entries.get(registryKey) === entry) {
          this.#entries.delete(registryKey);
        }
        // A waiter that has not received a body must not wait for ever: the
        // verdict "nothing will be published" is what the caller answers with
        // a conflict.
        publish(null);
      },
    };

    this.#entries.set(registryKey, entry);
    return { kind: 'created', publication: { result, publish, release: entry.release } };
  }

  /**
   * Waits for a publication's result, bounded by `timeoutMs`.
   *
   * Returns `null` when the publication settled with nothing to publish, or
   * when the bound ran out - in which case the caller answers with a conflict
   * rather than a body it cannot verify.
   */
  async awaitResult(
    publication: { readonly result: Promise<InFlightResult> },
    timeoutMs: number = DEFAULT_INFLIGHT_AWAIT_MS,
  ): Promise<InFlightResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expiry = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    try {
      return await Promise.race([publication.result, expiry]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
