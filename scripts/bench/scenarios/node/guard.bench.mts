/**
 * Scenario: how long does the inference guard take?
 *
 * The guard is the deployment-wide brake on billable provider calls. Every
 * billable turn reserves a slot before the provider is called and releases
 * it afterwards, and both halves are a Durable Object storage transaction.
 *
 * The *decision* is a pure function - `decideReservation()` and
 * `applyRelease()` in `worker/src/security/inference-guard.ts` - and it is
 * what the benchmark measures here, on Node, with many samples. The full
 * round trip through the Durable Object is measured in the Workers runtime
 * by `scenarios/api/api-round-trip.bench.mts`, which drives the real
 * `InferenceGuard` object.
 *
 * The state used is a realistic one: a live deployment has reservations in
 * flight and a partially spent hourly budget.
 */

import {
  applyRelease,
  decideReservation,
  initialGuardState,
  type GuardRequest,
  type GuardState,
} from '../../../../worker/src/security/inference-guard.js';
import { it } from 'vitest';

import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

const LIMITS = {
  sponsoredEnabled: true,
  hourlyBudget: 200,
  maxInFlight: 4,
  maxByokInFlight: 8,
};

/** A guard state with live reservations and a partly spent budget. */
function liveState(now: number): GuardState {
  const base = initialGuardState(now);
  return {
    ...base,
    used: 37,
    reservations: [
      {
        id: 'res-1',
        reservedAt: now,
        expiresAt: now + 120_000,
        sponsored: true,
        visitorCredential: false,
      },
      {
        id: 'res-2',
        reservedAt: now,
        expiresAt: now + 120_000,
        sponsored: false,
        visitorCredential: true,
      },
    ],
  };
}

it('records the cost of a guard reservation decision', async () => {
  const now = 1_700_000_000_000;
  const state = liveState(now);
  const request: GuardRequest = { billable: true, visitorCredential: false };
  let counter = 0;

  const record = await measure({
    id: 'guard.decide-reserve',
    title: 'Decide a guard reservation',
    category: 'guard',
    unit: 'ms',
    description:
      'Decide one billable reservation with `decideReservation()` in ' +
      '`worker/src/security/inference-guard.ts`, against a state with two ' +
      'live reservations and a partly spent budget.',
    runtime: 'node',
    warmup: 500,
    samples: 800,
    budgetMs: 30000,
    notes: [
      'The decision is pure: it sweeps the expired reservations, checks the ' +
        'sponsored gate, the budget and the concurrency limits, and returns ' +
        'the next state.',
    ],
    meta: { liveReservations: state.reservations.length, used: state.used },
    run: () => {
      counter += 1;
      decideReservation(state, request, LIMITS, now, () => `res-${counter}`);
    },
  });
  await publishRecord(record);
});

it('records the cost of releasing a guard reservation', async () => {
  const now = 1_700_000_000_000;
  const state = liveState(now);

  const record = await measure({
    id: 'guard.apply-release',
    title: 'Release a guard reservation',
    category: 'guard',
    unit: 'ms',
    description:
      'Release one reservation with `applyRelease()` in ' +
      '`worker/src/security/inference-guard.ts`.',
    runtime: 'node',
    warmup: 500,
    samples: 800,
    budgetMs: 30000,
    meta: { liveReservations: state.reservations.length },
    run: () => {
      applyRelease(state, 'res-1', 'post-dispatch', now);
    },
  });
  await publishRecord(record);
});

it('records the cost of a guard reservation with eight requests in flight', async () => {
  const now = 1_700_000_000_000;
  const state = liveState(now);
  const request: GuardRequest = { billable: true, visitorCredential: false };
  let counter = 0;

  const record = await measure({
    id: 'guard.decide-reserve.concurrency-8',
    title: 'Decide a guard reservation, eight in flight',
    category: 'guard',
    unit: 'ms',
    description:
      'Eight concurrent guard reservation decisions. The sample is the mean ' + 'of the eight.',
    runtime: 'node',
    concurrency: 8,
    warmup: 100,
    samples: 300,
    budgetMs: 30000,
    run: () => {
      counter += 1;
      decideReservation(state, request, LIMITS, now, () => `res-${counter}`);
    },
  });
  await publishRecord(record);
});
