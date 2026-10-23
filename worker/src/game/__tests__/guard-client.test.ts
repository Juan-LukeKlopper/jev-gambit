/**
 * The game Durable Object's client for the inference guard.
 *
 * The client's whole job is to be unbreakable in the safe direction: a
 * billable call that cannot be checked against the guard must not happen, and
 * a non-billable call must not be broken by a guard that is unreachable.
 */

import { describe, expect, it } from 'vitest';

import type { WorkerEnv } from '../../env.js';
import {
  GUARD_OBJECT_NAME,
  releaseInference,
  releaseInferenceSlot,
  reserveInference,
} from '../guard-client.js';

/** Builds a JSON response for the fake guard. */
function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A stand-in for the guard's Durable Object namespace. */
function namespaceOf(fetch: (request: Request) => Promise<Response>): {
  namespace: DurableObjectNamespace;
  recorded: { request?: Request };
} {
  const recorded: { request?: Request } = {};
  const namespace = {
    idFromName: (name: string) => ({ name }) as unknown as DurableObjectId,
    get: () =>
      ({
        fetch: (input: unknown, init?: RequestInit) => {
          const request = typeof input === 'string' ? new Request(input, init) : (input as Request);
          recorded.request = request;
          return fetch(request);
        },
      }) as unknown as DurableObjectStub,
  } as unknown as DurableObjectNamespace;
  return { namespace, recorded };
}

/** The environment the client is given. */
function envWith(namespace: DurableObjectNamespace): WorkerEnv {
  return { INFERENCE_GUARD: namespace };
}

describe('reserveInference', () => {
  it('reports the guard decision', async () => {
    const { namespace } = namespaceOf(() =>
      Promise.resolve(
        jsonResponse({
          allowed: false,
          reason: 'deployment-budget',
          remaining: 0,
          resetsAt: 1_000,
          inFlight: 3,
        }),
      ),
    );

    const reservation = await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: true,
      visitorCredential: true,
      requestId: 'request-1',
    });

    expect(reservation.allowed).toBe(false);
    expect(reservation.reason).toBe('deployment-budget');
    expect(reservation.remaining).toBe(0);
  });

  it('never sends a credential to the guard', async () => {
    const { namespace, recorded } = namespaceOf(() =>
      Promise.resolve(jsonResponse({ allowed: true })),
    );

    await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: true,
      visitorCredential: false,
      requestId: 'request-1',
    });

    const request = recorded.request;
    expect(request).toBeDefined();
    if (request === undefined) {
      throw new Error('the guard was never called');
    }
    expect(request.url).toContain('/reserve');
    const body = await request.json<Record<string, unknown>>();
    expect(body.sessionId).toBe('session-1');
    expect(body.billable).toBe(true);
    expect(body.visitorCredential).toBe(false);
    expect(body.requestId).toBe('request-1');
    expect(Object.keys(body).sort()).toEqual([
      'billable',
      'requestId',
      'sessionId',
      'visitorCredential',
    ]);
  });

  it('fails closed for a billable call when the guard is not bound', async () => {
    const reservation = await reserveInference(
      {},
      {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: true,
        requestId: 'request-1',
      },
    );

    expect(reservation.allowed).toBe(false);
    expect(reservation.reason).toBe('guard-unavailable');
  });

  it('fails closed for a billable call when the guard cannot be reached', async () => {
    const { namespace } = namespaceOf(() => Promise.reject(new Error('the guard is unreachable')));

    const reservation = await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: true,
      visitorCredential: true,
      requestId: 'request-1',
    });

    expect(reservation.allowed).toBe(false);
    expect(reservation.reason).toBe('guard-unavailable');
  });

  it('fails closed for a billable call when the guard answers with an error', async () => {
    const { namespace } = namespaceOf(() => Promise.resolve(new Response('nope', { status: 500 })));

    const reservation = await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: true,
      visitorCredential: true,
      requestId: 'request-1',
    });

    expect(reservation.allowed).toBe(false);
    expect(reservation.reason).toBe('guard-unavailable');
  });

  it('fails closed for a billable call when the guard answers with nonsense', async () => {
    const { namespace } = namespaceOf(() => Promise.resolve(jsonResponse({ nonsense: true })));

    const reservation = await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: true,
      visitorCredential: true,
      requestId: 'request-1',
    });

    expect(reservation.allowed).toBe(false);
    expect(reservation.reason).toBe('guard-unavailable');
  });

  it('allows a non-billable call when the guard cannot be reached', async () => {
    const { namespace } = namespaceOf(() => Promise.reject(new Error('the guard is unreachable')));

    const reservation = await reserveInference(envWith(namespace), {
      sessionId: 'session-1',
      billable: false,
      visitorCredential: false,
      requestId: 'request-1',
    });

    expect(reservation.allowed).toBe(true);
    expect(reservation.reason).toBeUndefined();
  });

  it('allows a non-billable call when the guard is not bound', async () => {
    const reservation = await reserveInference(
      {},
      {
        sessionId: 'session-1',
        billable: false,
        visitorCredential: false,
        requestId: 'request-1',
      },
    );

    expect(reservation.allowed).toBe(true);
  });
});

describe('releaseInference (deprecated no-op)', () => {
  it('does not contact the guard', async () => {
    const { namespace, recorded } = namespaceOf(() =>
      Promise.resolve(jsonResponse({ allowed: true })),
    );

    await expect(releaseInference(envWith(namespace), 'session-1')).resolves.toBeUndefined();
    expect(recorded.request).toBeUndefined();
  });

  it('does nothing when the guard is not bound', async () => {
    await expect(releaseInference({}, 'session-1')).resolves.toBeUndefined();
  });
});

describe('releaseInferenceSlot', () => {
  it('reports whether the slot was released', async () => {
    const { namespace } = namespaceOf(() => Promise.resolve(jsonResponse({ released: true })));

    const result = await releaseInferenceSlot(envWith(namespace), {
      reservationId: 'res-1',
      outcome: 'post-dispatch',
    });

    expect(result.released).toBe(true);
  });

  it('swallows a transport failure', async () => {
    const { namespace } = namespaceOf(() => Promise.reject(new Error('the guard is unreachable')));

    const result = await releaseInferenceSlot(envWith(namespace), {
      reservationId: 'res-1',
      outcome: 'post-dispatch',
    });

    expect(result.released).toBe(false);
  });

  it('does nothing when the guard is not bound', async () => {
    const result = await releaseInferenceSlot(
      {},
      {
        reservationId: 'res-1',
        outcome: 'post-dispatch',
      },
    );

    expect(result.released).toBe(false);
  });

  it('reaches the one deployment-wide instance', async () => {
    const names: string[] = [];
    const namespace = {
      idFromName: (name: string) => {
        names.push(name);
        return { name } as unknown as DurableObjectId;
      },
      get: () =>
        ({
          fetch: () => Promise.resolve(jsonResponse({ released: true })),
        }) as unknown as DurableObjectStub,
    } as unknown as DurableObjectNamespace;

    await releaseInferenceSlot(envWith(namespace), {
      reservationId: 'res-1',
      outcome: 'post-dispatch',
    });

    expect(names).toEqual([GUARD_OBJECT_NAME]);
  });
});
