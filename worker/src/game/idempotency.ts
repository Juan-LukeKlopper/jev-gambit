/**
 * Idempotency: one request, one provider call, however many times it is
 * retried.
 *
 * The rule this module encodes is deliberately small and pure, so it can be
 * tested without a runtime:
 *
 *  - a key that has never been seen is **first** - the caller does the work;
 *  - a key whose work is still running is **in-flight** - a second attempt
 *    must not start a second provider call;
 *  - a key whose work finished is **completed** - the stored response is
 *    replayed byte for byte;
 *  - a key reused for a *different* request is a **conflict**, whether or
 *    not the first attempt finished.
 *
 * "Different request" is decided by a fingerprint: a stable description of
 * what the request actually asked for. Two requests with the same key and the
 * same fingerprint are the same request; two with the same key and different
 * fingerprints are not, and replaying the first one's response would be a lie.
 */

import type { IdempotencyRecord } from './state.js';

/** What the caller should do with an idempotency key. */
export type IdempotencyOutcome =
  /** The key is new: reserve it and do the work. */
  | { readonly kind: 'first' }
  /** The same request is already running: do not start a second one. */
  | { readonly kind: 'in-flight' }
  /** The same request already finished: replay the stored response. */
  | { readonly kind: 'completed'; readonly response: string | null }
  /** The key was used for something else: refuse. */
  | { readonly kind: 'conflict' };

/**
 * Decides what an idempotency key means.
 *
 * @param record the stored record for this key, if there is one.
 * @param fingerprint what the request actually asked for.
 * @param presentedSessionId the session making this request.
 *
 * The session matters as much as the fingerprint. A *retry* of a request is
 * still the same request, and must be answered from the record rather than
 * refused - otherwise a client whose response was lost would be locked out
 * of a game it had already played, and the provider guarantee ("a completed
 * duplicate must not trigger inference again") could not be honoured.
 *
 * A key is not a bearer token: the session identifier comes from a verified
 * token, and the route checks that token's game and branch scope before the
 * Durable Object is reached. So a captured key on its own cannot reach this
 * code, and cannot be used to harvest a live session token.
 */
export function decideIdempotency(
  record: IdempotencyRecord | undefined,
  fingerprint: string,
  presentedSessionId: string,
): IdempotencyOutcome {
  if (record === undefined) {
    return { kind: 'first' };
  }
  if (record.fingerprint !== fingerprint) {
    return { kind: 'conflict' };
  }
  if (record.sessionId !== presentedSessionId) {
    // The same key and the same move, but a different session. This is not
    // the original request, so it must not receive the original's response.
    return { kind: 'conflict' };
  }
  if (record.status === 'completed') {
    return { kind: 'completed', response: record.response };
  }
  return { kind: 'in-flight' };
}

/** The storage key for an idempotency record. */
export function idempotencyKeyFor(branchId: string, key: string): string {
  return `${branchId}:${key}`;
}

/** The fingerprint of a move request. */
export function moveFingerprint(
  branchId: string,
  move: { readonly from: string; readonly to: string; readonly promotion?: string | undefined },
): string {
  return `${branchId}|${move.from}${move.to}${move.promotion ?? ''}`;
}

/** The fingerprint of a branch request. */
export function branchFingerprint(branchId: string, moveId: string): string {
  return `${branchId}|${moveId}`;
}
