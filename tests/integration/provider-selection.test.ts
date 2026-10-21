/**
 * Choosing a provider.
 *
 * The deployment advertises the providers it offers, and the browser picks
 * one when it creates a game. Two things have to hold: a provider the
 * deployment cannot reach must be refused rather than silently accepted, and
 * the refusal must happen before any outbound request is made — a provider
 * that is not configured has no business being called.
 *
 * The integration project runs with the default per-session budget, so the
 * budget is never the reason a request is refused here: the missing
 * credential is.
 */

import { describe, expect, it } from 'vitest';

import { callApi, expectErrorBody, jsonRequest } from './support/api.js';
import { withProviderTelemetry } from './support/telemetry.js';

describe('a provider the deployment cannot reach', () => {
  it('is refused when the model has to answer for it', async () => {
    const attempt = await withProviderTelemetry(async () =>
      callApi('/api/game', jsonRequest('POST', { provider: 'jev', humanColor: 'black' })),
    );

    // The deployment holds no TypeSafe credential, so the model cannot be
    // asked.
    expectErrorBody(attempt.value, 'provider-not-configured', 503);

    // No outbound provider request was made: the adapter refused locally,
    // before it had anything to send.
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);
  });

  it('is refused for a provider that needs an account identifier as well', async () => {
    const attempt = await withProviderTelemetry(async () =>
      callApi('/api/game', jsonRequest('POST', { provider: 'clef', humanColor: 'black' })),
    );

    expectErrorBody(attempt.value, 'provider-not-configured', 503);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);
  });

  it('is refused when the human plays White and the model has to answer later', async () => {
    // The game itself may be created — nothing is asked of the provider
    // yet — but the first move must not reach an unconfigured provider.
    const created = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'jev', humanColor: 'white' }),
    );
    expect(created.status).toBe(200);

    const body = created.body as {
      readonly gameId: string;
      readonly branchId: string;
      readonly sessionToken: string;
    };
    expect(typeof body.gameId).toBe('string');

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/move',
        jsonRequest('POST', {
          gameId: body.gameId,
          branchId: body.branchId,
          sessionToken: body.sessionToken,
          move: { from: 'e2', to: 'e4' },
          idempotencyKey: 'a-very-unique-idempotency-key',
        }),
      ),
    );

    expectErrorBody(attempt.value, 'provider-not-configured', 503);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);
  });
});
