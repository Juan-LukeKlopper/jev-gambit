/**
 * Scenario: how long does a full API round trip take?
 *
 * Everything here goes through the real Worker, in the real Workers
 * runtime, against the real Durable Objects: the router, the origin check,
 * the session-token verification, the Durable Object dispatch, the storage
 * read, the replay of the line, the serialisation of the response and the
 * telemetry line. Nothing about the request path is stubbed.
 *
 * The provider is the **mock** adapter, so no money is spent and no request
 * leaves the machine. The provider's own cost is measured separately, on
 * Node, by `scenarios/node/provider.bench.mts`; the difference between the
 * two numbers is the application's share of a turn.
 *
 * The Workers runtime's clock has a resolution of one millisecond, so a
 * sample is the mean of a batch of requests, and the batch size is recorded
 * with the samples.
 */

import { SELF } from 'cloudflare:test';
import { it } from 'vitest';

import { measure } from '../../lib/measure.mts';
import { countTelemetry } from '../../lib/telemetry.mts';
import { publishRecord } from '../../lib/writers.mts';

/** The origin the API is reached on. */
const ORIGIN = 'https://jevs-gambit.test';

/** How many requests one sample covers, when one request is in flight. */
const BATCH = 10;

/**
 * How many waves of concurrent requests one sample covers.
 *
 * A wave of eight concurrent requests to a 40-ply game costs several
 * seconds — not because the application is slow, but because the Workers
 * test pool reaches the Worker through a loopback that serialises
 * concurrent calls (the `api.health.concurrency-8` metric measures that
 * overhead on its own). One wave per sample keeps the sample count high
 * enough for a percentile to mean something.
 */
const WAVES = 1;

/** A session, as the client sees it. */
interface Session {
  gameId: string;
  branchId: string;
  sessionToken: string;
}

/** The parts of a response the scenario needs. */
interface ApiBody {
  readonly ply?: number;
  readonly legalMoves?: readonly { from: string; to: string; promotion?: string }[];
  readonly sessionToken?: string;
  readonly branchId?: string;
  readonly status?: { readonly over?: boolean };
  readonly error?: { readonly code?: string };
}

/** Calls the API and reads the whole response. */
async function callApi(path: string, init: RequestInit = {}): Promise<{ status: number; body: ApiBody }> {
  const response = await SELF.fetch(`${ORIGIN}${path}`, init);
  const text = await response.text();
  let body: ApiBody;
  try {
    body = text.trim() === '' ? {} : (JSON.parse(text) as ApiBody);
  } catch {
    body = {};
  }
  return { status: response.status, body };
}

/** Creates a game with the mock provider. */
async function createGame(): Promise<Session> {
  const response = await callApi('/api/game', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      // A fresh visitor identity per game, so the per-visitor admission cap
      // does not accumulate across the benchmark's many games.
      cookie: `__jg_visitor=${crypto.randomUUID()}`,
    },
    body: JSON.stringify({ provider: 'mock', humanColor: 'white' }),
  });
  if (response.status !== 200) {
    throw new Error(`the game could not be created: HTTP ${response.status}`);
  }
  const gameId = (response.body as { gameId?: string }).gameId;
  const branchId = (response.body as { branchId?: string }).branchId;
  const sessionToken = (response.body as { sessionToken?: string }).sessionToken;
  if (gameId === undefined || branchId === undefined || sessionToken === undefined) {
    throw new Error('the create response was not understood');
  }
  return { gameId, branchId, sessionToken };
}

/** The URL that reads a game's state. */
function statePath(session: Session): string {
  const params = new URLSearchParams({ gameId: session.gameId, branchId: session.branchId });
  return `/api/game?${params.toString()}`;
}

/**
 * Plays moves until the game holds `plies` half-moves.
 *
 * Each move is a full turn: the human's move and the model's answer, so
 * the line grows by two plies at a time.
 */
async function growTo(session: Session, plies: number): Promise<Session> {
  let current = session;
  let played = 0;
  while (played < plies) {
    const state = await callApi(statePath(current), {
      headers: { authorization: `Bearer ${current.sessionToken}` },
    });
    const moves = state.body.legalMoves ?? [];
    const move = moves.find((candidate) => candidate.promotion === undefined);
    if (move === undefined) {
      throw new Error('the position offers no move without a promotion');
    }
    const response = await callApi('/api/move', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        gameId: current.gameId,
        branchId: current.branchId,
        sessionToken: current.sessionToken,
        move: { from: move.from, to: move.to },
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    if (response.status !== 200) {
      throw new Error(`the move was refused: HTTP ${response.status}`);
    }
    if (response.body.sessionToken !== undefined) {
      current = { ...current, sessionToken: response.body.sessionToken };
    }
    if (response.body.branchId !== undefined) {
      current = { ...current, branchId: response.body.branchId };
    }
    played = response.body.ply ?? played + 2;
  }
  return current;
}

it('records the cost of a state request', async () => {
  const session = await growTo(await createGame(), 40);

  const record = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.state.read.40ply',
      title: 'Read the state of a 40-ply game',
      category: 'api',
      unit: 'ms',
      description:
        'One `GET /api/game` against the real Worker, for a game whose line ' +
        'holds 40 plies. The request goes through the router, the session ' +
        'check, the Durable Object, the storage read, the replay of the line ' +
        'and the serialisation of the response. Each sample is the mean of ' +
        '10 requests.',
      runtime: 'workers',
      batchSize: BATCH,
      warmup: 2,
      samples: 30,
      budgetMs: 30000,
      notes: [
        'The Workers runtime\'s clock has a resolution of one millisecond, ' +
          'so a sample is the mean of a batch of requests.',
        'The application\'s telemetry line is stubbed out during the ' +
          'measurement; the end-to-end cost of writing it is not included.',
      ],
      meta: { plies: 40, provider: 'mock', endpoint: 'GET /api/game' },
      run: async () => {
        for (let index = 0; index < BATCH; index += 1) {
          const response = await callApi(statePath(session), {
            headers: { authorization: `Bearer ${session.sessionToken}` },
          });
          if (response.status !== 200) {
            throw new Error(`the state request failed: HTTP ${response.status}`);
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...record.result,
    notes: [
      ...record.result.notes,
      `The application wrote ${record.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...record.result.meta, telemetryLines: record.lines },
  });
});

it('records the cost of a state request with eight requests in flight, on one game', async () => {
  const session = await growTo(await createGame(), 40);

  const record = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.state.read.40ply.concurrency-8.same-game',
      title: 'Read the state of a 40-ply game, eight in flight, one game',
      category: 'api',
      unit: 'ms',
      description:
        'Eight concurrent `GET /api/game` requests for the *same* game. A ' +
        'Durable Object serves one request at a time, so the eight are ' +
        'serialised by the object; the sample is the mean of the eight.',
      runtime: 'workers',
      concurrency: 8,
      batchSize: WAVES,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      notes: [
        'One Durable Object, eight requests: this measures the object\'s ' +
          'serialisation, not the deployment\'s throughput.',
      ],
      meta: { plies: 40, provider: 'mock', endpoint: 'GET /api/game' },
      run: async () => {
        for (let wave = 0; wave < BATCH; wave += 1) {
          const responses = await Promise.all(
            Array.from({ length: 8 }, async () =>
              callApi(statePath(session), {
                headers: { authorization: `Bearer ${session.sessionToken}` },
              }),
            ),
          );
          for (const response of responses) {
            if (response.status !== 200) {
              throw new Error(`the state request failed: HTTP ${response.status}`);
            }
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...record.result,
    notes: [
      ...record.result.notes,
      `The application wrote ${record.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...record.result.meta, telemetryLines: record.lines },
  });
});

it('records the cost of a state request with eight requests in flight, on eight games', async () => {
  const sessions: Session[] = [];
  for (let index = 0; index < 8; index += 1) {
    sessions.push(await growTo(await createGame(), 40));
  }

  const record = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.state.read.40ply.concurrency-8.distinct-games',
      title: 'Read the state of a 40-ply game, eight in flight, eight games',
      category: 'api',
      unit: 'ms',
      description:
        'Eight concurrent `GET /api/game` requests for eight *different* ' +
        'games, so eight Durable Objects are busy at once. This is what the ' +
        'deployment looks like under load; the sample is the mean of the ' +
        'eight.',
      runtime: 'workers',
      concurrency: 8,
      batchSize: WAVES,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      notes: ['Eight different games means eight different Durable Objects.'],
      meta: { plies: 40, provider: 'mock', endpoint: 'GET /api/game' },
      run: async () => {
        for (let wave = 0; wave < BATCH; wave += 1) {
          const responses = await Promise.all(
            sessions.map(async (session) =>
              callApi(statePath(session), {
                headers: { authorization: `Bearer ${session.sessionToken}` },
              }),
            ),
          );
          for (const response of responses) {
            if (response.status !== 200) {
              throw new Error(`the state request failed: HTTP ${response.status}`);
            }
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...record.result,
    notes: [
      ...record.result.notes,
      `The application wrote ${record.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...record.result.meta, telemetryLines: record.lines },
  });
});

it('records the cost of a whole turn, and of creating a game', async () => {
  const session = await growTo(await createGame(), 20);

  const turn = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.move.full-turn',
      title: 'Play one move and let the model answer',
      category: 'api',
      unit: 'ms',
      description:
        'One `POST /api/move` against the real Worker, with the mock ' +
        'provider. This is the whole turn: the two storage transactions ' +
        'around the provider call, the replay of the line, the provider ' +
        'call, the decision record and the serialised response. Each sample ' +
        'is the mean of 10 turns.',
      runtime: 'workers',
      batchSize: BATCH,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      notes: [
        'The mock provider\'s own cost is measured separately on Node; this ' +
          'number is the application\'s share of the turn plus the ' +
          'provider\'s.',
      ],
      meta: { provider: 'mock', endpoint: 'POST /api/move' },
      run: async () => {
        for (let index = 0; index < BATCH; index += 1) {
          const state = await callApi(statePath(session), {
            headers: { authorization: `Bearer ${session.sessionToken}` },
          });
          const moves = state.body.legalMoves ?? [];
          const move = moves.find((candidate) => candidate.promotion === undefined);
          if (move === undefined) {
            throw new Error('the position offers no move without a promotion');
          }
          const response = await callApi('/api/move', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              gameId: session.gameId,
              branchId: session.branchId,
              sessionToken: session.sessionToken,
              move: { from: move.from, to: move.to },
              idempotencyKey: crypto.randomUUID(),
            }),
          });
          if (response.status !== 200) {
            throw new Error(`the move was refused: HTTP ${response.status}`);
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...turn.result,
    notes: [
      ...turn.result.notes,
      `The application wrote ${turn.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...turn.result.meta, telemetryLines: turn.lines },
  });

  const create = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.create',
      title: 'Create a game',
      category: 'api',
      unit: 'ms',
      description:
        'One `POST /api/game` against the real Worker: the admission check, ' +
        'the Durable Object dispatch, the first storage write and the ' +
        'minted session token. Each sample is the mean of 10 creations.',
      runtime: 'workers',
      batchSize: BATCH,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      meta: { provider: 'mock', endpoint: 'POST /api/game' },
      run: async () => {
        for (let index = 0; index < BATCH; index += 1) {
          await createGame();
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...create.result,
    notes: [
      ...create.result.notes,
      `The application wrote ${create.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...create.result.meta, telemetryLines: create.lines },
  });
});

it('records the cost of the cheapest possible request', async () => {
  const record = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.health',
      title: 'Ask the Worker for its health',
      category: 'api',
      unit: 'ms',
      description:
        'One `GET /api/health`: the floor of the whole request path — the ' +
        'router, the origin check and the response. Every other number in ' +
        'this report is measured against this floor. Each sample is the mean ' +
        'of 10 requests.',
      runtime: 'workers',
      batchSize: BATCH,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      meta: { endpoint: 'GET /api/health' },
      run: async () => {
        for (let index = 0; index < BATCH; index += 1) {
          const response = await callApi('/api/health');
          if (response.status !== 200) {
            throw new Error(`the health request failed: HTTP ${response.status}`);
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...record.result,
    notes: [
      ...record.result.notes,
      `The application wrote ${record.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...record.result.meta, telemetryLines: record.lines },
  });
});

it('records what the test harness itself costs when requests are concurrent', async () => {
  const record = await countTelemetry(async () => {
    const measured = await measure({
      id: 'api.health.concurrency-8',
      title: 'Ask the Worker for its health, eight requests in flight',
      category: 'api',
      unit: 'ms',
      description:
        'Eight concurrent `GET /api/health` requests — a request that does no ' +
        'work at all. This measures the **harness**, not the application: ' +
        'the Workers test pool reaches the Worker through a loopback, and ' +
        'concurrent calls through that loopback are far more expensive than ' +
        'sequential ones. Every other eight-in-flight number in this report ' +
        'has to be read against this one.',
      runtime: 'workers',
      concurrency: 8,
      batchSize: WAVES,
      warmup: 2,
      samples: 20,
      budgetMs: 30000,
      notes: [
        'The health endpoint does no work: it is the router, the origin ' +
          'check and the response. Whatever this metric costs is the cost ' +
          'of the way the request reaches the Worker.',
      ],
      meta: { endpoint: 'GET /api/health' },
      run: async () => {
        const responses = await Promise.all(
          Array.from({ length: 8 }, async () => callApi('/api/health')),
        );
        for (const response of responses) {
          if (response.status !== 200) {
            throw new Error(`the health request failed: HTTP ${response.status}`);
          }
        }
      },
    });
    return measured;
  });
  await publishRecord({
    ...record.result,
    notes: [
      ...record.result.notes,
      `The application wrote ${record.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed, so the reported ' +
        'number excludes the cost of writing them.',
    ],
    meta: { ...record.result.meta, telemetryLines: record.lines },
  });
});
