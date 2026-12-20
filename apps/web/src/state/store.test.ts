/**
 * The state container.
 *
 * The store is the one place the interface reads from and writes to, so its
 * two properties matter: the state object is replaced, never mutated, and a
 * subscriber is told about every change - and can stop being told.
 */

import { describe, expect, it } from 'vitest';

import { initialState, Store, type AppState } from './store.js';

describe('the initial state', () => {
  it('is the landing screen, with no game and no session', () => {
    const state = initialState();

    expect(state.phase).toBe('landing');
    expect(state.style).toBe('balanced');
    expect(state.gameId).toBeNull();
    expect(state.branchId).toBeNull();
    expect(state.sessionToken).toBeNull();
    expect(state.branchTokens).toEqual({});
    expect(state.providers).toEqual([]);
    expect(state.branches).toEqual([]);
    expect(state.activeBranchId).toBeNull();
    expect(state.error).toBeNull();
  });

  it('is a fresh object every time', () => {
    const first = initialState();
    const second = initialState();

    expect(first).not.toBe(second);
    expect(first.branchTokens).not.toBe(second.branchTokens);
  });
});

describe('the store', () => {
  it('starts in the initial state', () => {
    const store = new Store();

    expect(store.getState()).toEqual(initialState());
  });

  it('merges a patch into the state', () => {
    const store = new Store();

    store.setState({ phase: 'playing', gameId: 'game-1', style: 'aggressive' });

    const state = store.getState();
    expect(state.phase).toBe('playing');
    expect(state.gameId).toBe('game-1');
    expect(state.style).toBe('aggressive');
    // The rest of the state survives.
    expect(state.turn).toBe('white');
  });

  it('replaces the state object rather than mutating it', () => {
    const store = new Store();
    const before = store.getState();

    store.setState({ phase: 'playing' });

    expect(store.getState()).not.toBe(before);
    expect(before.phase).toBe('landing');
  });

  it('tells every subscriber about a change', () => {
    const store = new Store();
    const seen: AppState[] = [];
    store.subscribe((state) => seen.push(state));

    store.setState({ phase: 'playing' });
    store.setState({ gameId: 'game-1' });

    expect(seen).toHaveLength(2);
    expect(seen[0]?.phase).toBe('playing');
    expect(seen[1]?.gameId).toBe('game-1');
  });

  it('stops telling a subscriber that has unsubscribed', () => {
    const store = new Store();
    const seen: AppState[] = [];
    const unsubscribe = store.subscribe((state) => seen.push(state));

    store.setState({ phase: 'playing' });
    unsubscribe();
    store.setState({ phase: 'over' });

    expect(seen).toHaveLength(1);
  });

  it('tells the subscribers in the order they subscribed', () => {
    const store = new Store();
    const order: string[] = [];
    store.subscribe(() => order.push('first'));
    store.subscribe(() => order.push('second'));

    store.setState({ phase: 'playing' });

    expect(order).toEqual(['first', 'second']);
  });
});
