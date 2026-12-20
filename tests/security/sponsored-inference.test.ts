/**
 * Sponsored inference: the deployment's own money, and the deployment's own
 * rules about who may spend it.
 *
 * A request that would be answered by a billable provider needs permission:
 * either a credential the visitor brought with them, or an explicit opt-in
 * by the deployment to spend its own credentials on a visitor's behalf.
 * Without one, the request has to be refused *before* any outbound call is
 * made - a refusal that still made the call would spend the money it was
 * refusing to spend.
 *
 * The deployment-wide inference guard makes that decision. It refuses a
 * billable call made **without** a visitor credential with
 * `provider-not-configured` (HTTP 503): the deployment does not pay for
 * model inference on a visitor's behalf, and that is a statement about the
 * deployment's configuration, not about the visitor's rate limit. It refuses
 * a call with `rate-limited` (HTTP 429) when the deployment's hourly budget
 * is exhausted or its concurrency cap is reached. A **non-billable** call -
 * the deterministic `mock` provider - is never counted and never refused.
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

/** A decision the deployment-wide inference guard recorded. */
interface GuardDecision {
  readonly outcome: 'allowed' | 'denied';
  readonly errorCode: string | undefined;
}

/**
 * The inference guard's own decision lines.
 *
 * The guard writes one structured line per decision: `outcome: "allowed"`
 * when the call may proceed, and `outcome: "denied"` with the reason when
 * it may not. Nothing else in the Worker writes an `outcome` field, so
 * these lines are the guard's alone.
 */
function guardDecisions(lines: readonly string[]): GuardDecision[] {
  const decisions: GuardDecision[] = [];
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue;
    }
    const record = parsed as Record<string, unknown>;
    if (record.outcome !== 'allowed' && record.outcome !== 'denied') {
      continue;
    }
    const errorCode = record.errorCode;
    decisions.push({
      outcome: record.outcome,
      errorCode: typeof errorCode === 'string' ? errorCode : undefined,
    });
  }
  return decisions;
}

describe('sponsored inference without a valid quota', () => {
  it('is denied before any provider is consulted', async () => {
    const attempt = await withProviderTelemetry(async () =>
      callApi('/api/game', jsonRequest('POST', { provider: 'jev', humanColor: 'black' })),
    );

    // The deployment does not pay for model inference on a visitor's
    // behalf, and that is a statement about the deployment's configuration
    // rather than a rate limit: the refusal is `provider-not-configured`,
    // not `rate-limited`.
    expectErrorBody(attempt.value, 'provider-not-configured', 503);

    // The provider was never consulted: no decision was taken at all.
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds.length).toBe(0);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);

    // The guard is what refused it, and it refused it for the sponsorship
    // rule - not because a counter was exhausted.
    const decisions = guardDecisions(attempt.telemetry.lines);
    expect(decisions.length).toBeGreaterThan(0);
    for (const decision of decisions) {
      expect(decision.outcome).toBe('denied');
      expect(decision.errorCode).toBe('sponsored-disabled');
    }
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
    //
    // The refusal here comes from the per-session budget, which this project
    // sets to zero - *not* from the sponsored-inference gate, which the
    // visitor's own credential satisfies. See the next test.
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
    for (const line of attempt.telemetry.lines) {
      expect(line, 'the credential was written to a server log line').not.toContain(
        'not-a-real-key-at-all',
      );
    }
  });
});

describe('sponsored inference with a visitor credential', () => {
  it('is not refused by the sponsored-inference gate', async () => {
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

    // The gate is the thing under test. A visitor's own credential satisfies
    // it, so the call is *not* refused as "this deployment does not pay for
    // model inference on a visitor's behalf".
    expect(attempt.value.status).not.toBe(503);
    expect(attempt.value.text).not.toContain('provider-not-configured');

    // The guard says so itself: it allowed the reservation, and it did not
    // deny it for the sponsorship rule.
    const decisions = guardDecisions(attempt.telemetry.lines);
    expect(decisions.length).toBeGreaterThan(0);
    for (const decision of decisions) {
      expect(decision.outcome).toBe('allowed');
      expect(decision.errorCode).toBeUndefined();
    }

    // What refuses the request instead is a different gate - the per-session
    // budget, which this project sets to zero - and it says so.
    expectErrorBody(attempt.value, 'rate-limited', 429);

    // No provider was consulted, and the credential was never echoed.
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds.length).toBe(0);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);
    expect(attempt.value.text).not.toContain('not-a-real-key-at-all');
  });

  it('is not refused by the gate for a non-billable provider either', async () => {
    // The `mock` provider costs the deployment nothing, so it is never
    // counted against the budget and never refused by the gate.
    const attempt = await withProviderTelemetry(async () =>
      callApi('/api/game', jsonRequest('POST', { provider: 'mock', humanColor: 'black' })),
    );

    expect(attempt.value.status).toBe(200);

    const decisions = guardDecisions(attempt.telemetry.lines);
    expect(decisions.length).toBeGreaterThan(0);
    for (const decision of decisions) {
      expect(decision.outcome).toBe('allowed');
    }
  });
});
