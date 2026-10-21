/**
 * Sponsored inference: the deployment's own money, and the deployment's own
 * rules about who may spend it.
 *
 * A request that would be answered by a billable provider needs a valid
 * quota: either a credential the deployment holds, or one the visitor
 * brought with them. Without one, the request has to be refused *before* any
 * outbound call is made — a refusal that still made the call would spend the
 * money it was refusing to spend.
 *
 * The security project runs with a per-session budget of zero billable
 * requests (see `vitest.security.config.ts`), so "no quota left" is the
 * state every session in this file starts in.
 */

import { describe, expect, it } from 'vitest';

import {
  callApi,
  expectErrorBody,
  expectErrorBodyWith,
  jsonRequest,
} from '../integration/support/api.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

/** The providers that cost money. */
const BILLABLE_PROVIDERS = ['jev', 'clef', 'openai'] as const;

describe('sponsored inference without a valid quota', () => {
  it('is denied before any provider is consulted', async () => {
    const attempt = await withProviderTelemetry(async () =>
      callApi('/api/game', jsonRequest('POST', { provider: 'jev', humanColor: 'black' })),
    );

    // The session has no budget left, so the request is refused by the
    // budget rather than by the provider.
    expectErrorBody(attempt.value, 'rate-limited', 429);

    // The provider was never consulted: no decision was taken at all.
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds.length).toBe(0);
  });

  it('is denied for every billable provider', async () => {
    for (const provider of BILLABLE_PROVIDERS) {
      const attempt = await withProviderTelemetry(async () =>
        callApi('/api/game', jsonRequest('POST', { provider, humanColor: 'black' })),
      );

      expect(
        attempt.value.status,
        `provider ${provider} was not refused: ${attempt.value.text}`,
      ).toBeGreaterThanOrEqual(400);
      expectErrorBodyWith(attempt.value, ['rate-limited', 'provider-not-configured'], [429, 503]);
      expect(attempt.telemetry.providerCalls, `provider ${provider} was consulted`).toBe(0);
      expect(attempt.telemetry.providerRequestIds.length).toBe(0);
    }
  });

  it('is denied even when the visitor brings a credential of their own', async () => {
    // The visitor's key buys inference, not quota: the session's budget is
    // the deployment's budget.
    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/game',
        jsonRequest('POST', {
          provider: 'jev',
          humanColor: 'black',
          credential: { provider: 'jev', apiKey: 'not-a-real-key-at-all' },
        }),
      ),
    );

    expect(attempt.value.status).toBeGreaterThanOrEqual(400);
    expect(attempt.telemetry.providerCalls).toBe(0);
    // The credential is never echoed back.
    expect(attempt.value.text).not.toContain('not-a-real-key-at-all');
  });

  it('never echoes a visitor credential back', async () => {
    // A credential the visitor brings is used for one outbound call and then
    // discarded. It is never stored, never logged and never returned.
    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/game',
        jsonRequest('POST', {
          provider: 'jev',
          humanColor: 'white',
          credential: { provider: 'jev', apiKey: 'not-a-real-key-at-all' },
        }),
      ),
    );

    expect(attempt.value.text).not.toContain('not-a-real-key-at-all');
    expect(attempt.telemetry.providerCalls).toBe(0);
  });
});
