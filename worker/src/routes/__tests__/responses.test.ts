/**
 * The responses, checked against the contract.
 *
 * The contract schemas are the shared seam between the browser and the
 * server. A response that does not satisfy them is a bug on this side of
 * the seam, and the browser would rather be told the server sent something
 * unreadable than render a position the server invented.
 *
 * These tests drive the real game service and the real registry, and then
 * validate what came back with the contract schemas.
 */

import { describe, expect, it } from 'vitest';
import {
  branchResponseSchema,
  createGameResponseSchema,
  errorResponseSchema,
  gameStateResponseSchema,
  moveResponseSchema,
  providersResponseSchema,
} from '@jevs-gambit/contracts';

import { createProviderRegistry } from '../../providers/index.js';
import { handleGameSessionRequest } from '../../game/handler.js';
import { providersRoute } from '../providers.js';
import { createServices } from '../context.js';
import { createHarness, internalRequest, readJson, testEnv } from '../../game/__tests__/helpers.js';

describe('response contracts', () => {
  it('validates the provider list', async () => {
    const env = testEnv();
    const registry = createProviderRegistry(env);
    const services = createServices(env);
    // The real registry, not the test one.
    const response = providersRoute({ ...services, registry });
    const parsed = providersResponseSchema.safeParse(JSON.parse(await response.text()));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.providers.length).toBeGreaterThan(0);
      expect(parsed.data.demoMode).toBe(true);
    }
  });

  it('validates the responses of a whole turn', async () => {
    const harness = createHarness();
    const env = harness.env;

    const createResponse = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/create', {
        requestId: 'req-contract-0001',
        gameId: 'g_contracttest1',
        provider: 'mock',
        humanColor: 'white',
      }),
    );
    expect(createResponse.status).toBe(200);
    const created = await readJson<unknown>(createResponse);
    const createParsed = createGameResponseSchema.safeParse(created);
    expect(createParsed.success).toBe(true);
    if (!createParsed.success) {
      return;
    }

    const claims = await harness.tokens.verify(createParsed.data.sessionToken);

    const moveResponse = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/move', {
        requestId: 'req-contract-0002',
        gameId: createParsed.data.gameId,
        branchId: createParsed.data.branchId,
        sessionId: claims.sessionId,
        idempotencyKey: 'idem-contract-001',
        move: { from: 'e2', to: 'e4' },
      }),
    );
    expect(moveResponse.status).toBe(200);
    const moved = await readJson<unknown>(moveResponse);
    const moveParsed = moveResponseSchema.safeParse(moved);
    expect(moveParsed.success).toBe(true);
    if (!moveParsed.success) {
      return;
    }

    const alternative = moveParsed.data.alternatives[0];
    expect(alternative).toBeDefined();
    if (alternative === undefined) {
      return;
    }

    // The move rotated the session token, so the branch request must use the
    // new one — exactly as a client would.
    const moveClaims = await harness.tokens.verify(moveParsed.data.sessionToken);

    const branchResponse = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-contract-0003',
        gameId: createParsed.data.gameId,
        branchId: createParsed.data.branchId,
        sessionId: moveClaims.sessionId,
        idempotencyKey: 'idem-contract-002',
        moveId: alternative.id,
      }),
    );
    expect(branchResponse.status).toBe(200);
    const branched = await readJson<unknown>(branchResponse);
    const branchParsed = branchResponseSchema.safeParse(branched);
    expect(branchParsed.success).toBe(true);
    if (!branchParsed.success) {
      return;
    }

    const branchClaims = await harness.tokens.verify(branchParsed.data.sessionToken);

    const stateResponse = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/state', {
        requestId: 'req-contract-0004',
        gameId: createParsed.data.gameId,
        branchId: branchParsed.data.branchId,
        sessionId: branchClaims.sessionId,
      }),
    );
    expect(stateResponse.status).toBe(200);
    const state = await readJson<unknown>(stateResponse);
    const stateParsed = gameStateResponseSchema.safeParse(state);
    expect(stateParsed.success).toBe(true);

    expect(env.STATE_SIGNING_KEY).toBeDefined();
  });

  it('validates the error body', async () => {
    const harness = createHarness();
    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/move', {
        requestId: 'req-contract-0005',
        gameId: 'g_contracttest1',
        branchId: 'main',
        sessionId: 'not-a-session',
        idempotencyKey: 'idem-contract-003',
        move: { from: 'e2', to: 'e4' },
      }),
    );
    expect(response.status).toBe(404);
    const parsed = errorResponseSchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
  });
});
