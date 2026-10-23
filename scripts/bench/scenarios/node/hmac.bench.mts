/**
 * Scenario: how long does the session signing cost?
 *
 * Every response the Worker sends carries a session token, and every request
 * it accepts carries one in the `Authorization` header. The token is an
 * HMAC-SHA-256 signature over the claims, made with Web Crypto.
 *
 * Two operations are measured separately, because they are paid at different
 * moments: the server *mints* a token on every response, and it *verifies*
 * one on every request that carries one. The key import is measured too,
 * because it is the cost of building the keyring — and it is paid once per
 * environment, not once per request.
 */

import type { WorkerEnv } from '../../../../worker/src/env.js';
import {
  SigningKeyring,
  type SessionClaims,
} from '../../../../worker/src/security/session-token.js';
import { it } from 'vitest';

import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

/** A test-only signing key. It is not a credential for anything. */
const TEST_KEY = 'd701e8128c8a8ca5271517b8e284d5227d59346b55366822070c052aedd31522';

const CLAIMS: SessionClaims = {
  gameId: 'bench-game-00000000',
  branchId: 'main',
  sessionId: 'bench-session-00000000',
  issuedAt: 1_700_000_000_000,
  expiresAt: 1_700_000_000_000 + 2 * 60 * 60 * 1000,
};

it('records the cost of signing and verifying a session token', async () => {
  const env = { STATE_SIGNING_KEY: TEST_KEY, STATE_SIGNING_KEY_ID: 'k1' } as WorkerEnv;
  const keyring = await SigningKeyring.fromEnv(env);
  const token = await keyring.sign(CLAIMS);

  const sign = await measure({
    id: 'hmac.sign',
    title: 'Sign a session token',
    category: 'hmac',
    unit: 'ms',
    description:
      'Mint a session token with `SigningKeyring.sign()` in ' +
      '`worker/src/security/session-token.ts`: an HMAC-SHA-256 signature over ' +
      'the claims, base64url encoded.',
    runtime: 'node',
    warmup: 200,
    samples: 600,
    budgetMs: 30000,
    notes: ['The server mints one token per response.'],
    run: async () => {
      await keyring.sign(CLAIMS);
    },
  });
  await publishRecord(sign);

  const verify = await measure({
    id: 'hmac.verify',
    title: 'Verify a session token',
    category: 'hmac',
    unit: 'ms',
    description:
      'Verify a session token with `SigningKeyring.verify()` in ' +
      '`worker/src/security/session-token.ts`.',
    runtime: 'node',
    warmup: 200,
    samples: 600,
    budgetMs: 30000,
    notes: ['The server verifies one token per authenticated request.'],
    run: async () => {
      await keyring.verify(token, CLAIMS.issuedAt + 1000);
    },
  });
  await publishRecord(verify);

  const importKey = await measure({
    id: 'hmac.import-key',
    title: 'Build the signing keyring',
    category: 'hmac',
    unit: 'ms',
    description:
      'Import the HMAC key with `SigningKeyring.fromEnv()`. This is paid ' +
      'once per environment, because the keyring is cached.',
    runtime: 'node',
    warmup: 20,
    samples: 100,
    budgetMs: 30000,
    run: async () => {
      await SigningKeyring.fromEnv(env);
    },
  });
  await publishRecord(importKey);
});

it('records the cost of signing a session token with eight requests in flight', async () => {
  const env = { STATE_SIGNING_KEY: TEST_KEY, STATE_SIGNING_KEY_ID: 'k1' } as WorkerEnv;
  const keyring = await SigningKeyring.fromEnv(env);

  const record = await measure({
    id: 'hmac.sign.concurrency-8',
    title: 'Sign a session token, eight in flight',
    category: 'hmac',
    unit: 'ms',
    description:
      'Eight concurrent token signatures. The sample is the mean of the eight.',
    runtime: 'node',
    concurrency: 8,
    warmup: 50,
    samples: 200,
    budgetMs: 30000,
    run: async () => {
      await keyring.sign(CLAIMS);
    },
  });
  await publishRecord(record);
});
