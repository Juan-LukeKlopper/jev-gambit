/**
 * The API's basic surface: the health probe, the provider list and the
 * creation of a game.
 *
 * These are the three endpoints the browser depends on before it can show a
 * board, so they are checked against the contract rather than against the
 * implementation.
 */

import { DEFAULT_POSITION } from '@jevs-gambit/chess-core';
import { CONTRACT_VERSION } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { callApi, createGame, readProviders } from './support/api.js';

describe('GET /api/health', () => {
  it('answers with 200', async () => {
    const response = await callApi('/api/health');
    expect(response.status).toBe(200);
  });
});

describe('GET /api/providers', () => {
  it('advertises the four providers the contract allows', async () => {
    const body = await readProviders();
    expect(body.contractVersion).toBe(CONTRACT_VERSION);
    expect([...body.providers.map((provider) => provider.id)].sort()).toEqual([
      'clef',
      'jev',
      'mock',
      'openai',
    ]);
  });

  it('reports demo mode when no billable credential is configured', async () => {
    const body = await readProviders();
    expect(body.demoMode).toBe(true);
    for (const provider of body.providers) {
      if (provider.billable) {
        expect(provider.configured).toBe(false);
      }
    }
  });
});

describe('POST /api/game', () => {
  it('creates a game that satisfies the contract', async () => {
    const created = await createGame({ provider: 'mock', humanColor: 'white' });

    expect(created.contractVersion).toBe(CONTRACT_VERSION);
    expect(created.provider).toBe('mock');
    expect(created.humanColor).toBe('white');
    expect(created.turn).toBe('white');
    expect(created.fen).toBe(DEFAULT_POSITION);
    expect(created.status.over).toBe(false);
    expect(created.gameId.length).toBeGreaterThan(0);
    expect(created.branchId.length).toBeGreaterThan(0);
    expect(created.sessionToken.length).toBeGreaterThanOrEqual(16);
  });

  it('offers the twenty legal opening moves', async () => {
    const created = await createGame({ provider: 'mock' });
    expect(created.legalMoves.length).toBe(20);
    expect(created.legalMoves.every((move) => move.id.length >= 4)).toBe(true);
  });
});
