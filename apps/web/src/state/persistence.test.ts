/**
 * What is kept on the device, and what is not.
 *
 * The persistence policy is a security policy, not a convenience: the
 * browser keeps non-sensitive metadata so that a reload still shows the
 * timeline, and keeps the session tokens only when the player asked for it
 * and only in `sessionStorage`, which dies with the tab. The BYOK credential
 * is nowhere: there is no function here that writes one, and none that
 * reads one.
 */

import { describe, expect, it } from 'vitest';

import {
  browserLocalStorage,
  browserSessionStorage,
  clearSavedGame,
  clearSessionTokens,
  KEEP_SIGNED_IN_KEY,
  loadKeepSignedIn,
  loadSavedGame,
  loadSessionTokens,
  SAVED_GAME_KEY,
  saveKeepSignedIn,
  saveSavedGame,
  saveSessionTokens,
  SESSION_TOKENS_KEY,
  type KeyValueStorage,
  type SavedGame,
} from './persistence.js';

/** An in-memory stand-in for a browser storage. */
function memoryStorage(): KeyValueStorage & { readonly written: Map<string, string> } {
  const written = new Map<string, string>();
  return {
    written,
    getItem: (key) => written.get(key) ?? null,
    setItem: (key, value) => {
      written.set(key, value);
    },
    removeItem: (key) => {
      written.delete(key);
    },
  };
}

/** A storage that refuses every operation. */
function refusingStorage(): KeyValueStorage {
  return {
    getItem: () => {
      throw new Error('the browser refused');
    },
    setItem: () => {
      throw new Error('the browser refused');
    },
    removeItem: () => {
      throw new Error('the browser refused');
    },
  };
}

/** A storage whose reads throw but whose writes work. */
function unreadableStorage(): KeyValueStorage {
  return {
    getItem: () => {
      throw new Error('the browser refused');
    },
    setItem: () => undefined,
    removeItem: () => undefined,
  };
}

const SAVED: SavedGame = {
  gameId: 'game-1',
  branchId: 'main',
  provider: 'jev',
  humanColor: 'white',
  style: 'defensive',
  branches: [
    { branchId: 'main', parentBranchId: null, ply: 0, san: null },
    { branchId: 'branch-1', parentBranchId: 'main', ply: 4, san: 'e5' },
  ],
};

describe('the browser storages', () => {
  it('are null when the browser has none', () => {
    // The unit project runs on Node, which has no localStorage.
    expect(browserLocalStorage()).toBeNull();
    expect(browserSessionStorage()).toBeNull();
  });

  it('are null when the browser refuses them', () => {
    const globals = globalThis as unknown as { localStorage?: Storage };
    const previous = globals.localStorage;
    Object.defineProperty(globals, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('the browser refused');
      },
    });

    try {
      expect(browserLocalStorage()).toBeNull();
    } finally {
      if (previous === undefined) {
        delete globals.localStorage;
      } else {
        Object.defineProperty(globals, 'localStorage', {
          configurable: true,
          value: previous,
        });
      }
    }
  });
});

describe('the saved game', () => {
  it('is nothing when there is no storage', () => {
    expect(loadSavedGame(null)).toBeNull();
  });

  it('is nothing when nothing was saved', () => {
    expect(loadSavedGame(memoryStorage())).toBeNull();
  });

  it('is nothing when the record cannot be parsed', () => {
    const storage = memoryStorage();
    storage.setItem(SAVED_GAME_KEY, 'not json');

    expect(loadSavedGame(storage)).toBeNull();
  });

  it('is nothing when the record is not an object', () => {
    const storage = memoryStorage();
    storage.setItem(SAVED_GAME_KEY, '"a string"');

    expect(loadSavedGame(storage)).toBeNull();
  });

  it('is nothing when the record names no game', () => {
    const storage = memoryStorage();
    storage.setItem(SAVED_GAME_KEY, JSON.stringify({ branchId: 'main' }));

    expect(loadSavedGame(storage)).toBeNull();
  });

  it('is nothing when the record names no branch', () => {
    const storage = memoryStorage();
    storage.setItem(SAVED_GAME_KEY, JSON.stringify({ gameId: 'game-1' }));

    expect(loadSavedGame(storage)).toBeNull();
  });

  it('is read back with its branches', () => {
    const storage = memoryStorage();
    saveSavedGame(storage, SAVED);

    expect(loadSavedGame(storage)).toEqual(SAVED);
  });

  it('is null when the record has no provider, rather than guessing', () => {
    const storage = memoryStorage();
    storage.setItem(SAVED_GAME_KEY, JSON.stringify({ gameId: 'game-1', branchId: 'main' }));

    // A missing provider is an unreadable record: the interface must never
    // attribute a save to a provider that did not play.
    expect(loadSavedGame(storage)).toBeNull();
  });

  it('falls back to a sensible colour when the record has none, but only with a known provider', () => {
    const storage = memoryStorage();
    storage.setItem(
      SAVED_GAME_KEY,
      JSON.stringify({ gameId: 'game-1', branchId: 'main', provider: 'mock' }),
    );

    const loaded = loadSavedGame(storage);
    expect(loaded?.provider).toBe('mock');
    expect(loaded?.humanColor).toBe('white');
    expect(loaded?.style).toBe('balanced');
    expect(loaded?.branches).toEqual([]);
  });

  it('defaults an older save with no style to balanced', () => {
    const storage = memoryStorage();
    storage.setItem(
      SAVED_GAME_KEY,
      JSON.stringify({ gameId: 'game-1', branchId: 'main', provider: 'jev', humanColor: 'black' }),
    );

    expect(loadSavedGame(storage)?.style).toBe('balanced');
  });

  it('preserves a saved style and rejects an unknown one', () => {
    const storage = memoryStorage();
    saveSavedGame(storage, SAVED);
    expect(loadSavedGame(storage)?.style).toBe('defensive');

    storage.setItem(
      SAVED_GAME_KEY,
      JSON.stringify({
        gameId: 'game-1',
        branchId: 'main',
        provider: 'jev',
        humanColor: 'white',
        style: 'reckless',
      }),
    );
    expect(loadSavedGame(storage)?.style).toBe('balanced');
  });

  it('drops the branches it cannot understand', () => {
    const storage = memoryStorage();
    storage.setItem(
      SAVED_GAME_KEY,
      JSON.stringify({
        gameId: 'game-1',
        branchId: 'main',
        provider: 'mock',
        branches: [
          { branchId: 'branch-1', parentBranchId: 'main', ply: 4, san: 'e5' },
          { branchId: '', ply: 2 },
          'not an object',
          null,
        ],
      }),
    );

    const loaded = loadSavedGame(storage);
    expect(loaded?.branches).toEqual([
      { branchId: 'branch-1', parentBranchId: 'main', ply: 4, san: 'e5' },
    ]);
  });

  it('fills in the fields a branch record is missing', () => {
    const storage = memoryStorage();
    storage.setItem(
      SAVED_GAME_KEY,
      JSON.stringify({
        gameId: 'game-1',
        branchId: 'main',
        provider: 'mock',
        branches: [{ branchId: 'branch-1' }],
      }),
    );

    const loaded = loadSavedGame(storage);
    expect(loaded?.branches).toEqual([
      { branchId: 'branch-1', parentBranchId: null, ply: 0, san: null },
    ]);
  });

  it('keeps only non-sensitive metadata', () => {
    const storage = memoryStorage();

    saveSavedGame(storage, SAVED);

    const written = storage.written.get(SAVED_GAME_KEY) ?? '';
    expect(written).toContain('game-1');
    expect(written).toContain('branch-1');
    // No token, no key, no position.
    expect(written).not.toContain('token');
    expect(written).not.toContain('apiKey');
    const parsed = JSON.parse(written) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('fen');
    expect(Object.keys(parsed).sort()).toEqual([
      'branchId',
      'branches',
      'gameId',
      'humanColor',
      'provider',
      'style',
    ]);
    expect(written).toContain('defensive');
  });

  it('is not written when there is no storage', () => {
    expect(() => saveSavedGame(null, SAVED)).not.toThrow();
  });

  it('is not written when the storage refuses', () => {
    expect(() => saveSavedGame(refusingStorage(), SAVED)).not.toThrow();
  });

  it('is forgotten when it is cleared', () => {
    const storage = memoryStorage();
    saveSavedGame(storage, SAVED);

    clearSavedGame(storage);

    expect(loadSavedGame(storage)).toBeNull();
  });

  it('is not cleared when there is no storage', () => {
    expect(() => clearSavedGame(null)).not.toThrow();
  });

  it('is not cleared when the storage refuses', () => {
    expect(() => clearSavedGame(refusingStorage())).not.toThrow();
  });
});

describe('the session tokens', () => {
  it('are nothing when the player did not opt in', () => {
    expect(loadSessionTokens(null)).toBeNull();
    expect(loadSessionTokens(memoryStorage())).toBeNull();
  });

  it('are nothing when the record cannot be parsed', () => {
    const storage = memoryStorage();
    storage.setItem(SESSION_TOKENS_KEY, 'not json');

    expect(loadSessionTokens(storage)).toBeNull();
  });

  it('are nothing when the record is not an object', () => {
    const storage = memoryStorage();
    storage.setItem(SESSION_TOKENS_KEY, '[]');

    expect(loadSessionTokens(storage)).toBeNull();
  });

  it('are nothing when the record is null', () => {
    const storage = memoryStorage();
    storage.setItem(SESSION_TOKENS_KEY, 'null');

    expect(loadSessionTokens(storage)).toBeNull();
  });

  it('are nothing when every token is empty', () => {
    const storage = memoryStorage();
    storage.setItem(SESSION_TOKENS_KEY, JSON.stringify({ main: '' }));

    expect(loadSessionTokens(storage)).toBeNull();
  });

  it('are read back, one per branch', () => {
    const storage = memoryStorage();
    saveSessionTokens(storage, { main: 'token-main', 'branch-1': 'token-branch' });

    expect(loadSessionTokens(storage)).toEqual({ main: 'token-main', 'branch-1': 'token-branch' });
  });

  it('drop the tokens that are empty', () => {
    const storage = memoryStorage();
    storage.setItem(
      SESSION_TOKENS_KEY,
      JSON.stringify({ main: 'token-main', 'branch-1': '', 'branch-2': 42 }),
    );

    expect(loadSessionTokens(storage)).toEqual({ main: 'token-main' });
  });

  it('are not written when there is no storage', () => {
    expect(() => saveSessionTokens(null, { main: 'token' })).not.toThrow();
  });

  it('are not written when the storage refuses', () => {
    expect(() => saveSessionTokens(refusingStorage(), { main: 'token' })).not.toThrow();
  });

  it('are forgotten when they are cleared', () => {
    const storage = memoryStorage();
    saveSessionTokens(storage, { main: 'token' });

    clearSessionTokens(storage);

    expect(loadSessionTokens(storage)).toBeNull();
  });

  it('are not cleared when there is no storage', () => {
    expect(() => clearSessionTokens(null)).not.toThrow();
  });
});

describe('the “keep me signed in on this tab” choice', () => {
  it('is off by default', () => {
    expect(loadKeepSignedIn(null)).toBe(false);
    expect(loadKeepSignedIn(memoryStorage())).toBe(false);
  });

  it('is off when the storage refuses', () => {
    expect(loadKeepSignedIn(unreadableStorage())).toBe(false);
  });

  it('is recorded when the player asks for it', () => {
    const storage = memoryStorage();

    saveKeepSignedIn(storage, true);

    expect(loadKeepSignedIn(storage)).toBe(true);
    expect(storage.written.get(KEEP_SIGNED_IN_KEY)).toBe('true');
  });

  it('is forgotten when the player changes their mind', () => {
    const storage = memoryStorage();
    saveKeepSignedIn(storage, true);

    saveKeepSignedIn(storage, false);

    expect(loadKeepSignedIn(storage)).toBe(false);
    expect(storage.written.has(KEEP_SIGNED_IN_KEY)).toBe(false);
  });

  it('is not recorded when there is no storage', () => {
    expect(() => saveKeepSignedIn(null, true)).not.toThrow();
  });

  it('is not recorded when the storage refuses', () => {
    expect(() => saveKeepSignedIn(refusingStorage(), true)).not.toThrow();
  });
});
