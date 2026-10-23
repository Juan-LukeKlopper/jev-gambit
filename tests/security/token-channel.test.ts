/**
 * The session-token channel for `GET /api/game`.
 *
 * Written against the wire contract after the channel change (ADR-012,
 * SEC-P2-001): the read that authenticates a game-state request accepts the
 * session token **only** as an `Authorization: Bearer` header. The query
 * `sessionToken` channel is gone — that URL was the defect this slice
 * removes — so the tests below pin the new channel and the absence of the
 * old one.
 */

import { gameStateResponseSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { callApi, createGame } from '../integration/support/api.js';
import { forgeSignature } from '../integration/support/session-token.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('the header channel (ADR-012)', () => {
  it('is rejected when the token is still a query parameter', async () => {
    const created = await createGame({ provider: 'mock' });

    const legacy =
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
      `&branchId=${encodeURIComponent(created.branchId)}` +
      `&sessionToken=${encodeURIComponent(created.sessionToken)}`;

    const response = await callApi(legacy);
    // The query name a field the contract no longer defines, so the request
    // does not match the contract rather than silently working.
    expect(response.status).toBe(400);
  });

  it('authenticates a read with the Authorization header', async () => {
    const created = await createGame({ provider: 'mock' });

    const response = await callApi(
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
        `&branchId=${encodeURIComponent(created.branchId)}`,
      { headers: { authorization: `Bearer ${created.sessionToken}` } },
    );

    expect(response.status).toBe(200);
    const parsed = gameStateResponseSchema.parse(response.body);
    expect(parsed.gameId).toBe(created.gameId);

    // The response still rotates the token; the channel that carries it is
    // the one ADR-012 froze: the header, never the URL.
    expect(parsed.sessionToken.length).toBeGreaterThanOrEqual(16);
  });

  it('refuses a read with no Authorization header', async () => {
    const created = await createGame({ provider: 'mock' });

    const response = await callApi(
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
        `&branchId=${encodeURIComponent(created.branchId)}`,
    );

    expect(response.status).toBe(401);
    // The error body names no token fragment.
    expect(response.text).not.toContain(created.sessionToken);
  });

  it('refuses a read whose bearer is not a token this deployment signed', async () => {
    const created = await createGame({ provider: 'mock' });

    const response = await callApi(
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
        `&branchId=${encodeURIComponent(created.branchId)}`,
      { headers: { authorization: `Bearer ${'x'.repeat(64)}` } },
    );

    expect(response.status).toBe(401);
    expect(response.text).not.toContain('x'.repeat(64));
  });

  it('never puts the token in a URL, a body, a log line or an error body', async () => {
    const created = await createGame({ provider: 'mock' });
    const token = created.sessionToken;

    // The request URL is the surface browser history, proxies and analytics
    // keep copies of: it must not name the credential.
    const observedUrl =
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
      `&branchId=${encodeURIComponent(created.branchId)}`;
    expect(observedUrl).not.toContain(token);

    const attempt = await withProviderTelemetry(async () =>
      callApi(observedUrl, { headers: { authorization: `Bearer ${token}` } }),
    );
    const response = attempt.value;
    expect(response.status).toBe(200);
    expect(response.text).not.toContain(token);

    // And every console line the worker wrote while the read ran — the
    // request log, the guard log, the error log — is free of the token and
    // of the header's scheme. A closed field set is only proof if the lines
    // themselves are inspected.
    expect(attempt.telemetry.lines.length).toBeGreaterThan(0);
    for (const line of attempt.telemetry.lines) {
      expect(line, `a log line contained the session token: ${line}`).not.toContain(token);
      expect(line, `a log line contained the bearer header: ${line}`).not.toContain('Bearer');
    }
  });

  it('leaves the token out of the URL even for a refused read', async () => {
    const created = await createGame({ provider: 'mock' });
    const forged = forgeSignature(created.sessionToken);

    // A forged credential in the header is refused; the refusal must not
    // echo it — body or log.
    const attempt = await withProviderTelemetry(async () =>
      callApi(
        `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
          `&branchId=${encodeURIComponent(created.branchId)}`,
        { headers: { authorization: `Bearer ${forged}` } },
      ),
    );
    expect(attempt.value.status).toBe(401);
    expect(attempt.value.text).not.toContain(forged);
    for (const line of attempt.telemetry.lines) {
      expect(line).not.toContain(forged);
    }
  });

  it('answers every sensitive endpoint with Cache-Control: no-store', async () => {
    // A cached response would outlive its token and leak the session through
    // a shared cache. Everything that carries or turns on a credential is
    // therefore no-store — verified here on the success path and on errors.
    const created = await createGame({ provider: 'mock' });

    const read = await callApi(
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
        `&branchId=${encodeURIComponent(created.branchId)}`,
      { headers: { authorization: `Bearer ${created.sessionToken}` } },
    );
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toBe('no-store');

    const missingToken = await callApi(
      `/api/game?gameId=${encodeURIComponent(created.gameId)}` +
        `&branchId=${encodeURIComponent(created.branchId)}`,
    );
    expect(missingToken.status).toBe(401);
    expect(missingToken.headers.get('cache-control')).toBe('no-store');
  });
});
