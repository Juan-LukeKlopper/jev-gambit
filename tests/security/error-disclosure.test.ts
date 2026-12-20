/**
 * Error responses leak nothing.
 *
 * An error body is something a browser shows to a person and something an
 * operator reads in a log. It must therefore carry a stable code and a
 * readable sentence - and nothing else: no stack trace, no session token,
 * no signing key, no credential, and no fragment of a provider's response.
 */

import { env } from 'cloudflare:workers';
import { errorResponseSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  callApi,
  createGame,
  jsonRequest,
  newIdempotencyKey,
  sessionOf,
  submitMove,
} from '../integration/support/api.js';
import { forgeSignature } from '../integration/support/session-token.js';

/** The names whose values must never appear in an error body. */
const SECRET_NAMES = [
  'STATE_SIGNING_KEY',
  'STATE_SIGNING_KEY_PREVIOUS',
  'TYPESAFE_API_KEY',
  'OPENAI_API_KEY',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
];

/** The secrets this deployment actually holds. */
function secrets(): string[] {
  const found: string[] = [];
  for (const name of SECRET_NAMES) {
    const value = env[name];
    if (typeof value === 'string' && value.length >= 8) {
      found.push(value);
    }
  }
  return found;
}

describe('an error response', () => {
  it('never carries the session token, the signing key or a credential', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const failures = [
      // An illegal move.
      await submitMove(session, { from: 'e2', to: 'e5' }),
      // A forged token.
      await submitMove(
        { ...session, sessionToken: forgeSignature(created.sessionToken) },
        {
          from: 'e2',
          to: 'e4',
        },
      ),
      // A token that was never issued.
      await submitMove({ ...session, sessionToken: 'x'.repeat(64) }, { from: 'e2', to: 'e4' }),
      // A route that does not exist.
      await callApi('/api/does-not-exist'),
      // A body that is not JSON.
      await callApi('/api/game', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not json',
      }),
      // A body that is too large.
      await callApi('/api/game', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'mock', padding: 'x'.repeat(20_000) }),
      }),
      // A request that names a field the contract does not define.
      await callApi(
        '/api/game',
        jsonRequest('POST', { provider: 'mock', humanColor: 'white', extra: newIdempotencyKey() }),
      ),
    ];

    expect(failures.length).toBeGreaterThan(0);

    for (const failure of failures) {
      expect(failure.status).toBeGreaterThanOrEqual(400);

      // The body is exactly the contract's error shape: a strict schema, so
      // an extra field - a stack trace, a debug dump - would not parse.
      const parsed = errorResponseSchema.parse(failure.body);

      // The session token is not in it.
      expect(failure.text).not.toContain(created.sessionToken);

      // No secret is in it.
      for (const secret of secrets()) {
        expect(failure.text).not.toContain(secret);
      }

      // And nothing that looks like a stack frame or a key.
      expect(failure.text).not.toMatch(/at\s+\w+\s+\(/);
      expect(failure.text).not.toContain('STATE_SIGNING_KEY');
      expect(failure.text).not.toMatch(/\bBearer\b/);
      expect(parsed.error.message.length).toBeGreaterThan(0);
      expect(parsed.error.requestId.length).toBeGreaterThan(0);
    }
  });

  it('does not echo the request back', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await submitMove(
      { ...session, sessionToken: 'x'.repeat(64) },
      { from: 'e2', to: 'e4' },
      newIdempotencyKey(),
    );

    // The forged token is not reflected in the answer.
    expect(response.text).not.toContain('x'.repeat(64));
    expect(response.text).not.toContain(session.gameId);
  });
});
