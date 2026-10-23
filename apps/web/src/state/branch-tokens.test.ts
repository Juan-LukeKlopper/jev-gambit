/**
 * The per-branch session-token map.
 *
 * A session token is scoped to one branch of one game, and every request
 * must carry the token of the branch it addresses. The map therefore keeps
 * one token per branch, and branching never throws the mainline's token
 * away — losing it would strand the player on the branch they walked down
 * to.
 */

import { describe, expect, it } from 'vitest';

import {
  branchIdOfToken,
  hasToken,
  MAINLINE_BRANCH_ID,
  tokenEntries,
  tokenFor,
  withoutToken,
  withToken,
} from './branch-tokens.js';

/** Builds a token whose payload names a branch. */
function tokenForBranch(branchId: string): string {
  const claims = JSON.stringify({
    gameId: 'game-1',
    branchId,
    sessionId: 'session-1',
    issuedAt: 0,
    expiresAt: 1,
  });
  const payload = Buffer.from(claims, 'utf8').toString('base64url');
  return `v1.k1.${payload}.signature`;
}

describe('the token map', () => {
  it('is empty to begin with', () => {
    expect(tokenFor({}, MAINLINE_BRANCH_ID)).toBeNull();
    expect(hasToken({}, MAINLINE_BRANCH_ID)).toBe(false);
  });

  it('keeps the token of a branch', () => {
    const tokens = withToken({}, MAINLINE_BRANCH_ID, 'token-main');

    expect(tokenFor(tokens, MAINLINE_BRANCH_ID)).toBe('token-main');
    expect(hasToken(tokens, MAINLINE_BRANCH_ID)).toBe(true);
  });

  it('keeps every other branch’s token when a new one is added', () => {
    const tokens = withToken(
      withToken({}, MAINLINE_BRANCH_ID, 'token-main'),
      'branch-1',
      'token-1',
    );

    expect(tokenFor(tokens, MAINLINE_BRANCH_ID)).toBe('token-main');
    expect(tokenFor(tokens, 'branch-1')).toBe('token-1');
  });

  it('replaces the token of a branch that already has one', () => {
    const tokens = withToken(withToken({}, MAINLINE_BRANCH_ID, 'old'), MAINLINE_BRANCH_ID, 'new');

    expect(tokenFor(tokens, MAINLINE_BRANCH_ID)).toBe('new');
  });

  it('does not change the map it was given', () => {
    const original = {};
    withToken(original, MAINLINE_BRANCH_ID, 'token');

    expect(original).toEqual({});
  });

  it('forgets one branch’s token and keeps the rest', () => {
    const tokens = withoutToken(
      withToken(withToken({}, MAINLINE_BRANCH_ID, 'token-main'), 'branch-1', 'token-1'),
      'branch-1',
    );

    expect(tokenFor(tokens, MAINLINE_BRANCH_ID)).toBe('token-main');
    expect(hasToken(tokens, 'branch-1')).toBe(false);
  });

  it('lists every branch that has a token', () => {
    const tokens = withToken(
      withToken({}, MAINLINE_BRANCH_ID, 'token-main'),
      'branch-1',
      'token-1',
    );

    expect(tokenEntries(tokens)).toEqual([
      [MAINLINE_BRANCH_ID, 'token-main'],
      ['branch-1', 'token-1'],
    ]);
  });
});

describe('reading the branch out of a token', () => {
  it('reads the branch the token opens', () => {
    expect(branchIdOfToken(tokenForBranch('branch-7'))).toBe('branch-7');
  });

  it('reads the mainline', () => {
    expect(branchIdOfToken(tokenForBranch(MAINLINE_BRANCH_ID))).toBe(MAINLINE_BRANCH_ID);
  });

  it('refuses a token that is not made of four parts', () => {
    expect(branchIdOfToken('v1.k1.payload')).toBeNull();
    expect(branchIdOfToken('')).toBeNull();
  });

  it('refuses a token whose payload cannot be decoded', () => {
    expect(branchIdOfToken('v1.k1.!!!.signature')).toBeNull();
  });

  it('refuses a token whose payload is not JSON', () => {
    const payload = Buffer.from('not json', 'utf8').toString('base64url');

    expect(branchIdOfToken(`v1.k1.${payload}.signature`)).toBeNull();
  });

  it('refuses a token whose payload is not an object', () => {
    const payload = Buffer.from('"a string"', 'utf8').toString('base64url');

    expect(branchIdOfToken(`v1.k1.${payload}.signature`)).toBeNull();
  });

  it('refuses a token whose payload names no branch', () => {
    const payload = Buffer.from(JSON.stringify({ gameId: 'game-1' }), 'utf8').toString('base64url');

    expect(branchIdOfToken(`v1.k1.${payload}.signature`)).toBeNull();
  });

  it('refuses a token whose branch is not a string', () => {
    const payload = Buffer.from(JSON.stringify({ branchId: 42 }), 'utf8').toString('base64url');

    expect(branchIdOfToken(`v1.k1.${payload}.signature`)).toBeNull();
  });
});
