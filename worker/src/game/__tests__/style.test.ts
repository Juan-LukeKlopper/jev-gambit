/**
 * Play style persistence and propagation through the game service.
 *
 * The style is chosen once when a game is created, stored on the
 * authoritative state, returned on every create/state/move/branch/resign
 * response, and passed to every model turn - including the opening move when
 * the human plays Black and the recovery turn after an ambiguous failure.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type {
  BranchResponse,
  CreateGameResponse,
  GameStateResponse,
  JevStyle,
  MoveResponse,
} from '@jevs-gambit/contracts';

import { armFault, disarmAll } from '../faults.js';
import { handleGameSessionRequest } from '../handler.js';
import { createHarness, internalRequest, readJson, testEnv, type TestHarness } from './helpers.js';

interface TestGame {
  readonly created: CreateGameResponse;
  readonly gameId: string;
  readonly sessionId: string;
}

async function createGame(
  harness: TestHarness,
  options: { readonly style?: JevStyle; readonly humanColor?: 'white' | 'black' } = {},
): Promise<TestGame> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/create', {
      requestId: 'req-style-create-1',
      gameId: 'g_styletest00001',
      provider: 'mock',
      humanColor: options.humanColor ?? 'white',
      ...(options.style === undefined ? {} : { style: options.style }),
    }),
  );
  expect(response.status).toBe(200);
  const created = await readJson<CreateGameResponse>(response);
  const claims = await harness.tokens.verify(created.sessionToken);
  return { created, gameId: created.gameId, sessionId: claims.sessionId };
}

async function playMove(
  harness: TestHarness,
  game: TestGame,
  options: { readonly key?: string; readonly branchId?: string } = {},
): Promise<Response> {
  return handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/move', {
      requestId: 'req-style-move-1',
      gameId: game.gameId,
      branchId: options.branchId ?? 'main',
      sessionId: game.sessionId,
      idempotencyKey: options.key ?? 'idem-style-move-01',
      move: { from: 'e2', to: 'e4' },
    }),
  );
}

describe('style on creation and the authoritative state', () => {
  it('defaults to balanced when the request carries no style', async () => {
    const harness = createHarness();
    const game = await createGame(harness);

    expect(game.created.style).toBe('balanced');
    expect((await harness.store.read())?.style).toBe('balanced');
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('persists and returns each chosen style', async () => {
    for (const style of ['balanced', 'defensive', 'aggressive'] as const) {
      const harness = createHarness();
      const game = await createGame(harness, { style });

      expect(game.created.style).toBe(style);
      expect((await harness.store.read())?.style).toBe(style);

      const state = await handleGameSessionRequest(
        harness.context,
        internalRequest('/internal/state', {
          requestId: 'req-style-state-1',
          gameId: game.gameId,
          branchId: 'main',
          sessionId: game.sessionId,
        }),
      );
      expect(state.status).toBe(200);
      const body = await readJson<GameStateResponse>(state);
      expect(body.style).toBe(style);
    }
  });

  it('passes the style to a normal model turn and returns it on responses', async () => {
    const harness = createHarness();
    const game = await createGame(harness, { style: 'aggressive' });

    const moved = await playMove(harness, game);
    expect(moved.status).toBe(200);
    const moveBody = await readJson<MoveResponse>(moved);
    expect(moveBody.style).toBe('aggressive');
    expect(harness.adapter.calls).toHaveLength(1);
    expect(harness.adapter.calls[0]?.style).toBe('aggressive');

    const alternative = moveBody.alternatives[0];
    expect(alternative).toBeDefined();
    if (alternative === undefined) {
      return;
    }
    const branched = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-style-branch-1',
        gameId: game.gameId,
        branchId: 'main',
        sessionId: game.sessionId,
        idempotencyKey: 'idem-style-branch-01',
        moveId: alternative.id,
      }),
    );
    expect(branched.status).toBe(200);
    const branchBody = await readJson<BranchResponse>(branched);
    expect(branchBody.style).toBe('aggressive');

    const resigned = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/resign', {
        requestId: 'req-style-resign-1',
        gameId: game.gameId,
        branchId: branchBody.branchId,
        sessionId: game.sessionId,
      }),
    );
    expect(resigned.status).toBe(200);
    const resignedBody = await readJson<GameStateResponse>(resigned);
    expect(resignedBody.style).toBe('aggressive');
  });

  it('passes the style to the opening move when the human plays Black', async () => {
    const harness = createHarness();
    const game = await createGame(harness, { style: 'defensive', humanColor: 'black' });

    expect(game.created.style).toBe('defensive');
    expect(game.created.turn).toBe('black');
    expect(harness.adapter.calls).toHaveLength(1);
    expect(harness.adapter.calls[0]?.style).toBe('defensive');
  });

  it('passes the style to a recovery turn after an ambiguous failure', async () => {
    const harness = createHarness({
      env: { ...testEnv(), RECOVERY_DISPATCH_ENABLED: 'true' },
    });
    const game = await createGame(harness, { style: 'aggressive' });
    const key = 'idem-style-recovery-1';

    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(harness, game, { key });
    expect(failed.status).toBe(500);
    disarmAll();

    const recovered = await playMove(harness, game, { key });
    expect(recovered.status).toBe(200);
    const body = await readJson<MoveResponse>(recovered);
    expect(body.style).toBe('aggressive');
    expect(harness.adapter.calls).toHaveLength(2);
    expect(harness.adapter.calls.map((call) => call.style)).toEqual(['aggressive', 'aggressive']);
  });
});

afterEach(() => {
  disarmAll();
});
