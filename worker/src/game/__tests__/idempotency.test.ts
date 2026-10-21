/**
 * The idempotency rule.
 *
 * This is the single most important behaviour in the move path, so it is
 * tested as a pure function: no store, no runtime, no provider.
 */

import { describe, expect, it } from 'vitest';

import {
  decideIdempotency,
  branchFingerprint,
  idempotencyKeyFor,
  moveFingerprint,
} from '../idempotency.js';
import type { IdempotencyRecord } from '../state.js';

function inFlight(fingerprint: string, sessionId = 'session-1'): IdempotencyRecord {
  return {
    status: 'in-flight',
    fingerprint,
    branchId: 'main',
    sessionId,
    startedAt: 0,
    response: null,
    statusCode: 200,
  };
}

function completed(
  fingerprint: string,
  response: string,
  sessionId = 'session-1',
): IdempotencyRecord {
  return {
    status: 'completed',
    fingerprint,
    branchId: 'main',
    sessionId,
    startedAt: 0,
    response,
    statusCode: 200,
  };
}

describe('decideIdempotency', () => {
  it('treats an unseen key as the first request', () => {
    expect(decideIdempotency(undefined, 'main|e2e4', 'session-1')).toEqual({ kind: 'first' });
  });

  it('treats a running request as in flight', () => {
    expect(decideIdempotency(inFlight('main|e2e4'), 'main|e2e4', 'session-1')).toEqual({
      kind: 'in-flight',
    });
  });

  it('replays a completed request', () => {
    expect(
      decideIdempotency(completed('main|e2e4', '{"ok":true}'), 'main|e2e4', 'session-1'),
    ).toEqual({
      kind: 'completed',
      response: '{"ok":true}',
    });
  });

  it('refuses a key that was reused for a different move', () => {
    expect(decideIdempotency(completed('main|e2e4', '{}'), 'main|d2d4', 'session-1')).toEqual({
      kind: 'conflict',
    });
    expect(decideIdempotency(inFlight('main|e2e4'), 'main|d2d4', 'session-1')).toEqual({
      kind: 'conflict',
    });
  });

  it('refuses a key replayed by a different session', () => {
    // The key is not a bearer token: only the session that made the original
    // request may replay it, so a captured key cannot be used to harvest a
    // live session token.
    expect(decideIdempotency(completed('main|e2e4', '{}'), 'main|e2e4', 'session-2')).toEqual({
      kind: 'conflict',
    });
    expect(decideIdempotency(inFlight('main|e2e4'), 'main|e2e4', 'session-2')).toEqual({
      kind: 'conflict',
    });
  });

  it('reports a completed record with no stored body as such', () => {
    const record = completed('main|e2e4', '{}');
    const withoutBody: IdempotencyRecord = { ...record, response: null };
    expect(decideIdempotency(withoutBody, 'main|e2e4', 'session-1')).toEqual({
      kind: 'completed',
      response: null,
    });
  });
});

describe('fingerprints', () => {
  it('separates two different moves', () => {
    expect(moveFingerprint('main', { from: 'e2', to: 'e4' })).not.toBe(
      moveFingerprint('main', { from: 'd2', to: 'd4' }),
    );
  });

  it('separates a promotion from a plain move', () => {
    expect(moveFingerprint('main', { from: 'e7', to: 'e8', promotion: 'q' })).not.toBe(
      moveFingerprint('main', { from: 'e7', to: 'e8' }),
    );
  });

  it('separates two branches', () => {
    expect(moveFingerprint('main', { from: 'e2', to: 'e4' })).not.toBe(
      moveFingerprint('b_1234abcd', { from: 'e2', to: 'e4' }),
    );
  });

  it('separates two branch requests', () => {
    expect(branchFingerprint('main', 'e7e5')).not.toBe(branchFingerprint('main', 'g8f6'));
  });
});

describe('idempotencyKeyFor', () => {
  it('scopes a key to its branch', () => {
    expect(idempotencyKeyFor('main', 'abc')).toBe('main:abc');
    expect(idempotencyKeyFor('b_1234abcd', 'abc')).toBe('b_1234abcd:abc');
  });
});
