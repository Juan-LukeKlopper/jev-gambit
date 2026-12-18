/**
 * The signed session tokens.
 *
 * A session token binds a browser session to one game and one branch, and
 * expires. The tests here pin the properties that make it a credential
 * rather than a hint:
 *
 *  - a token that was tampered with is refused;
 *  - a token signed by a key this deployment does not know is refused;
 *  - a token that has expired is refused;
 *  - a token that is not yet valid is refused;
 *  - a token signed by the *previous* key is still accepted during a
 *    rotation, and a token signed by the current key stops being accepted
 *    once the current key changes;
 *  - the claims that come back are exactly the claims that went in.
 */

import { describe, expect, it } from 'vitest';

import type { WorkerEnv } from '../../env.js';
import {
  newSessionClaims,
  newSessionId,
  SESSION_TOKEN_TTL_MS,
  SessionTokenError,
  SigningKeyring,
  type SessionClaims,
} from '../session-token.js';

const SECRET = 'a'.repeat(64);
const PREVIOUS_SECRET = 'b'.repeat(64);

/** Builds an environment with a signing key. */
function envWith(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return { STATE_SIGNING_KEY: SECRET, ...overrides };
}

/** Claims for a session, valid from now for the length of the token lifetime. */
function claims(overrides: Partial<SessionClaims> = {}): SessionClaims {
  const now = Date.now();
  return {
    gameId: 'game-1',
    branchId: 'main',
    sessionId: 'session-1',
    issuedAt: now,
    expiresAt: now + SESSION_TOKEN_TTL_MS,
    ...overrides,
  };
}

/** Awaits a promise that is expected to reject with a SessionTokenError. */
async function captureReason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof SessionTokenError) {
      return error.reason;
    }
    throw error;
  }
  throw new Error('expected the promise to reject');
}

/**
 * Signs an arbitrary payload with the deployment's key, exactly as the
 * keyring does.
 *
 * The keyring can only sign well-formed claims, so this is the only way to
 * produce a token whose *signature is good* and whose *payload is not* —
 * which is the case the payload checks exist for.
 */
async function signPayload(payload: string, keyId = 'k1', secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`v1.${keyId}.${payload}`),
  );
  const base64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `v1.${keyId}.${payload}.${base64}`;
}

/** The URL-safe base64 of some text, as the token payload is encoded. */
function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('building the keyring', () => {
  it('refuses to build without a signing key', async () => {
    await expect(SigningKeyring.fromEnv({})).rejects.toThrow(/STATE_SIGNING_KEY/);
  });

  it('refuses to build with a signing key that is too short', async () => {
    await expect(SigningKeyring.fromEnv({ STATE_SIGNING_KEY: 'too short' })).rejects.toThrow(
      /at least 32 characters/,
    );
  });

  it('refuses to build with a signing key that is only whitespace', async () => {
    await expect(SigningKeyring.fromEnv({ STATE_SIGNING_KEY: ' '.repeat(64) })).rejects.toThrow(
      /STATE_SIGNING_KEY/,
    );
  });

  it('names the current key', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith({ STATE_SIGNING_KEY_ID: 'k7' }));

    expect(keyring.currentKeyId).toBe('k7');
  });

  it('names the current key "k1" when the deployment does not', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    expect(keyring.currentKeyId).toBe('k1');
  });

  it('ignores a previous key that is too short', async () => {
    const keyring = await SigningKeyring.fromEnv(
      envWith({ STATE_SIGNING_KEY_PREVIOUS: 'short', STATE_SIGNING_KEY_PREVIOUS_ID: 'k0' }),
    );

    // The previous key is not accepted, so a token signed by it is unknown.
    const other = await SigningKeyring.fromEnv(
      envWith({ STATE_SIGNING_KEY: PREVIOUS_SECRET, STATE_SIGNING_KEY_ID: 'k0' }),
    );
    const token = await other.sign(claims());

    await expect(keyring.verify(token)).rejects.toMatchObject({ reason: 'unknown-key' });
  });
});

describe('signing and verifying', () => {
  it('returns the claims it signed', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims();

    const token = await keyring.sign(original);

    await expect(keyring.verify(token)).resolves.toEqual(original);
  });

  it('signs a token that carries the key id and the version', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith({ STATE_SIGNING_KEY_ID: 'k9' }));

    const token = await keyring.sign(claims());

    expect(token.split('.')[0]).toBe('v1');
    expect(token.split('.')[1]).toBe('k9');
    expect(token.split('.')).toHaveLength(4);
  });

  it('signs the same claims into the same token every time', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims();

    const first = await keyring.sign(original);
    const second = await keyring.sign(original);

    expect(first).toBe(second);
    await expect(keyring.verify(first)).resolves.toEqual(original);
    await expect(keyring.verify(second)).resolves.toEqual(original);
  });

  it('refuses a token that has been tampered with', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const token = await keyring.sign(claims());
    const parts = token.split('.');
    const payload = parts[2];
    expect(payload).toBeDefined();

    const forged = `${parts[0]}.${parts[1]}.${payload}.${'A'.repeat(43)}`;

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('bad-signature');
  });

  it('refuses a token whose signature is not decodable', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const token = await keyring.sign(claims());
    const parts = token.split('.');

    const forged = `${parts[0]}.${parts[1]}.${parts[2]}.not!base64!`;

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('bad-signature');
  });

  it('refuses a token whose signature differs only in base64url padding bits', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const token = await keyring.sign(claims());
    const parts = token.split('.');
    const signature = parts[3] ?? '';
    const last = signature.slice(-1);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const index = alphabet.indexOf(last);
    expect(index).toBeGreaterThanOrEqual(0);
    // Flip the lowest (unused) bit of the final character: the decoded bytes
    // are identical, but the token text is not the canonical encoding.
    const alternative = alphabet.charAt((index ^ 1) & 63);
    const forged = `${parts[0]}.${parts[1]}.${parts[2]}.${signature.slice(0, -1)}${alternative}`;

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('bad-signature');
  });

  it('refuses a correctly signed token whose payload is non-canonical base64url', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    let text = JSON.stringify(claims());
    // Trailing JSON whitespace is valid; ensure the byte length leaves unused
    // base64url padding bits in the final character.
    while (new TextEncoder().encode(text).byteLength % 3 === 0) {
      text += ' ';
    }
    const payload = base64Url(text);
    const last = payload.slice(-1);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const index = alphabet.indexOf(last);
    expect(index).toBeGreaterThanOrEqual(0);
    const alternative = alphabet.charAt((index ^ 1) & 63);
    const nonCanonical = `${payload.slice(0, -1)}${alternative}`;
    const forged = await signPayload(nonCanonical);

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token that is not made of four parts', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    for (const token of ['', 'v1.key.payload', 'v1.key.payload.signature.extra']) {
      await expect(captureReason(keyring.verify(token)), token).resolves.toBe('malformed');
    }
  });

  it('refuses a token of an unknown version', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const token = await keyring.sign(claims());
    const parts = token.split('.');

    const forged = `v2.${parts[1]}.${parts[2]}.${parts[3]}`;

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token signed by a key this deployment does not know', async () => {
    const stranger = await SigningKeyring.fromEnv(
      envWith({ STATE_SIGNING_KEY: PREVIOUS_SECRET, STATE_SIGNING_KEY_ID: 'k0' }),
    );
    const token = await stranger.sign(claims());

    const keyring = await SigningKeyring.fromEnv(envWith());

    await expect(captureReason(keyring.verify(token))).resolves.toBe('unknown-key');
  });

  it('refuses a token whose payload is not JSON', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    const forged = await signPayload(base64Url('not json'));

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token whose payload is not an object', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    const forged = await signPayload(base64Url('"a string"'));

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token whose payload is missing a claim', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    const forged = await signPayload(base64Url(JSON.stringify({ gameId: 'g-1' })));

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token whose payload has a claim of the wrong type', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());

    const forged = await signPayload(
      base64Url(
        JSON.stringify({
          gameId: 'g-1',
          branchId: 'main',
          sessionId: 's-1',
          issuedAt: 'yesterday',
          expiresAt: 1,
        }),
      ),
    );

    await expect(captureReason(keyring.verify(forged))).resolves.toBe('malformed');
  });

  it('refuses a token that has expired', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims({ issuedAt: 1_000, expiresAt: 2_000 });
    const token = await keyring.sign(original);

    await expect(captureReason(keyring.verify(token, 2_001))).resolves.toBe('expired');
  });

  it('refuses a token at the moment it expires', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims({ issuedAt: 1_000, expiresAt: 2_000 });
    const token = await keyring.sign(original);

    await expect(captureReason(keyring.verify(token, 2_000))).resolves.toBe('expired');
  });

  it('accepts a token one millisecond before it expires', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims({ issuedAt: 1_000, expiresAt: 2_000 });
    const token = await keyring.sign(original);

    await expect(keyring.verify(token, 1_999)).resolves.toBeTruthy();
  });

  it('refuses a token that is not valid yet', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims({ issuedAt: 10_000_000, expiresAt: 20_000_000 });
    const token = await keyring.sign(original);

    await expect(captureReason(keyring.verify(token, 1_000_000))).resolves.toBe('not-yet-valid');
  });

  it('tolerates a clock that is a minute behind', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const original = claims({ issuedAt: 10_000_000, expiresAt: 20_000_000 });
    const token = await keyring.sign(original);

    // 60 seconds of clock skew is allowed.
    await expect(keyring.verify(token, 10_000_000 - 60_000)).resolves.toBeTruthy();
  });
});

describe('key rotation', () => {
  it('accepts a token signed by the previous key', async () => {
    const old = await SigningKeyring.fromEnv(envWith({ STATE_SIGNING_KEY_ID: 'k0' }));
    const token = await old.sign(claims());

    const rotated = await SigningKeyring.fromEnv(
      envWith({
        STATE_SIGNING_KEY_ID: 'k1',
        STATE_SIGNING_KEY_PREVIOUS: SECRET,
        STATE_SIGNING_KEY_PREVIOUS_ID: 'k0',
      }),
    );

    await expect(rotated.verify(token)).resolves.toBeTruthy();
  });

  it('signs with the new key after the rotation', async () => {
    const rotated = await SigningKeyring.fromEnv(
      envWith({
        STATE_SIGNING_KEY_ID: 'k1',
        STATE_SIGNING_KEY_PREVIOUS: SECRET,
        STATE_SIGNING_KEY_PREVIOUS_ID: 'k0',
      }),
    );

    const token = await rotated.sign(claims());

    expect(token.split('.')[1]).toBe('k1');
  });

  it('stops accepting the old key once the previous key is dropped', async () => {
    const old = await SigningKeyring.fromEnv(envWith({ STATE_SIGNING_KEY_ID: 'k0' }));
    const token = await old.sign(claims());

    const dropped = await SigningKeyring.fromEnv(
      envWith({ STATE_SIGNING_KEY_ID: 'k1', STATE_SIGNING_KEY: PREVIOUS_SECRET }),
    );

    await expect(captureReason(dropped.verify(token))).resolves.toBe('unknown-key');
  });
});

describe('the session identifier', () => {
  it('is unguessable and different every time', () => {
    const first = newSessionId();
    const second = newSessionId();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('builds claims that expire after the token lifetime', () => {
    const now = 1_700_000_000_000;

    const built = newSessionClaims('game-1', 'main', now);

    expect(built.gameId).toBe('game-1');
    expect(built.branchId).toBe('main');
    expect(built.issuedAt).toBe(now);
    expect(built.expiresAt).toBe(now + SESSION_TOKEN_TTL_MS);
    expect(newSessionId()).not.toBe(built.sessionId);
  });

  it('builds claims that the keyring accepts', async () => {
    const keyring = await SigningKeyring.fromEnv(envWith());
    const built = newSessionClaims('game-1', 'main', Date.now());

    const token = await keyring.sign(built);

    await expect(keyring.verify(token)).resolves.toEqual(built);
  });
});
