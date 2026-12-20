/**
 * The request router.
 *
 * Two rules are asserted here: an unknown path is a `404`, and a known path
 * with the wrong method is a `405` - not a `404`, and not a silent success.
 */

import { describe, expect, it } from 'vitest';

import { matchRoute, normalisePath } from '../router.js';

describe('matchRoute', () => {
  it('matches the documented routes', () => {
    expect(matchRoute('POST', '/api/game')).toEqual({ kind: 'matched', route: 'createGame' });
    expect(matchRoute('GET', '/api/game')).toEqual({ kind: 'matched', route: 'gameState' });
    expect(matchRoute('POST', '/api/move')).toEqual({ kind: 'matched', route: 'move' });
    expect(matchRoute('POST', '/api/branch')).toEqual({ kind: 'matched', route: 'branch' });
    expect(matchRoute('POST', '/api/resign')).toEqual({ kind: 'matched', route: 'resign' });
    expect(matchRoute('GET', '/api/providers')).toEqual({ kind: 'matched', route: 'providers' });
    expect(matchRoute('GET', '/api/health')).toEqual({ kind: 'matched', route: 'health' });
  });

  it('reports an unknown path as not found', () => {
    expect(matchRoute('GET', '/api/nope')).toEqual({ kind: 'not-found' });
    expect(matchRoute('GET', '/')).toEqual({ kind: 'not-found' });
    expect(matchRoute('GET', '/api')).toEqual({ kind: 'not-found' });
  });

  it('reports a wrong method as method not allowed', () => {
    const match = matchRoute('GET', '/api/move');
    expect(match.kind).toBe('method-not-allowed');
    if (match.kind === 'method-not-allowed') {
      expect(match.allowed).toContain('POST');
    }
    expect(matchRoute('POST', '/api/providers').kind).toBe('method-not-allowed');
    expect(matchRoute('DELETE', '/api/game').kind).toBe('method-not-allowed');
  });

  it('ignores a single trailing slash', () => {
    expect(matchRoute('GET', '/api/health/')).toEqual({ kind: 'matched', route: 'health' });
  });
});

describe('normalisePath', () => {
  it('keeps the root path intact', () => {
    expect(normalisePath('/')).toBe('/');
  });

  it('strips one trailing slash', () => {
    expect(normalisePath('/api/game/')).toBe('/api/game');
  });
});
