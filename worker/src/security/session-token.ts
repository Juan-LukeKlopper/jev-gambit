/**
 * Signed session tokens.
 *
 * A session token binds a browser session to one game and one branch, and
 * expires. It is HMAC-signed with Web Crypto and carries the identifier of
 * the key that signed it, so a key rotation does not invalidate every live
 * session at once.
 *
 * **What a signature is and is not.** A signature proves the token was minted
 * by this deployment and has not been altered. It does *not* prevent replay:
 * a captured token is still a valid token until it expires. Replay resistance
 * comes from the Durable Object, which holds the authoritative turn state and
 * refuses to advance a game twice from the same position. The two mechanisms
 * are complementary and neither substitutes for the other.
 *
 * **The session identifier does not rotate.** It names the browser session
 * for the life of a game and is fixed when the game is created. An earlier
 * design rotated it on every state change, which made a superseded token
 * useless — but it also made an idempotent retry impossible: the retry
 * carried the superseded token, so the server could not tell "the same
 * request, sent again" from "a revoked session trying to act". The only way
 * to satisfy both would be to hand a live token to whoever presented the
 * revoked one, which is a session hijack in all but name.
 *
 * The trade is deliberate: a captured token stays usable until it expires.
 * That risk is bounded by a short expiry, by the token's scope to one game
 * and one branch, and by the per-session budget on billable inference.
 */

import type { WorkerEnv } from '../env.js';

/** The claims carried inside a session token. */
export interface SessionClaims {
  /** The game this session may act on. */
  readonly gameId: string;
  /** The branch this session is currently on. */
  readonly branchId: string;
  /** An opaque identifier for this browser session. */
  readonly sessionId: string;
  /** Issued-at, in epoch milliseconds. */
  readonly issuedAt: number;
  /** Expiry, in epoch milliseconds. */
  readonly expiresAt: number;
}

/** Why a token was rejected. */
export type SessionTokenFailure =
  'malformed' | 'unknown-key' | 'bad-signature' | 'expired' | 'not-yet-valid';

export class SessionTokenError extends Error {
  readonly reason: SessionTokenFailure;

  constructor(reason: SessionTokenFailure, message: string) {
    super(message);
    this.name = 'SessionTokenError';
    this.reason = reason;
  }
}

/**
 * How long a session token remains valid.
 *
 * Deliberately short: the session identifier does not rotate, so expiry is
 * the only thing that retires a captured token.
 */
export const SESSION_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

const TOKEN_VERSION = 'v1';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface KeyringEntry {
  readonly keyId: string;
  readonly key: CryptoKey;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padding = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padding));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Decodes a canonical unpadded base64url value, or returns null.
 *
 * Base64url has unused padding bits in its final character. Two different
 * strings can therefore decode to the same bytes — changing only those bits
 * changes the token text without changing the signature. A signature must be
 * accepted only when it is exactly the canonical encoding of the signed
 * bytes, so every textual change to a token is a different, invalid token.
 */
function decodeCanonicalBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  try {
    const decoded = base64UrlDecode(value);
    return base64UrlEncode(decoded) === value ? decoded : null;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * The set of keys a deployment accepts.
 *
 * The current key signs; the previous key verifies only. A rotation is
 * therefore: add the new key as current, keep the old one as previous for
 * the length of the longest session TTL, then drop it.
 */
export class SigningKeyring {
  private readonly current: KeyringEntry;
  private readonly previous: KeyringEntry | undefined;

  private constructor(current: KeyringEntry, previous: KeyringEntry | undefined) {
    this.current = current;
    this.previous = previous;
  }

  /** Build a keyring from the environment. */
  static async fromEnv(env: WorkerEnv): Promise<SigningKeyring> {
    const secret = env.STATE_SIGNING_KEY?.trim();
    if (secret === undefined || secret.length < 32) {
      throw new Error(
        'STATE_SIGNING_KEY must be set to at least 32 characters. Generate one with: ' +
          'node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"',
      );
    }
    const keyId = env.STATE_SIGNING_KEY_ID?.trim() ?? 'k1';
    const current: KeyringEntry = {
      keyId,
      key: await importHmacKey(secret),
    };

    const previousSecret = env.STATE_SIGNING_KEY_PREVIOUS?.trim();
    let previous: KeyringEntry | undefined;
    if (previousSecret !== undefined && previousSecret.length >= 32) {
      previous = {
        keyId: env.STATE_SIGNING_KEY_PREVIOUS_ID?.trim() ?? 'k0',
        key: await importHmacKey(previousSecret),
      };
    }

    return new SigningKeyring(current, previous);
  }

  /** The identifier of the key currently used for signing. */
  get currentKeyId(): string {
    return this.current.keyId;
  }

  private entryFor(keyId: string): KeyringEntry | undefined {
    if (keyId === this.current.keyId) {
      return this.current;
    }
    if (keyId === this.previous?.keyId) {
      return this.previous;
    }
    return undefined;
  }

  /** Sign claims into a compact token. */
  async sign(claims: SessionClaims): Promise<string> {
    const payload = base64UrlEncode(encoder.encode(JSON.stringify(claims)));
    const signature = await crypto.subtle.sign(
      'HMAC',
      this.current.key,
      encoder.encode(`${TOKEN_VERSION}.${this.current.keyId}.${payload}`),
    );
    return `${TOKEN_VERSION}.${this.current.keyId}.${payload}.${base64UrlEncode(new Uint8Array(signature))}`;
  }

  /**
   * Verify a token and return its claims.
   *
   * @throws SessionTokenError if the token is malformed, unsigned by this
   * deployment, expired, or not yet valid.
   */
  async verify(token: string, now: number = Date.now()): Promise<SessionClaims> {
    const parts = token.split('.');
    if (parts.length !== 4) {
      throw new SessionTokenError('malformed', 'session token is malformed');
    }
    const [version, keyId, payload, signature] = parts;
    if (
      version === undefined ||
      keyId === undefined ||
      payload === undefined ||
      signature === undefined
    ) {
      throw new SessionTokenError('malformed', 'session token is malformed');
    }
    if (version !== TOKEN_VERSION) {
      throw new SessionTokenError('malformed', `unsupported session token version: ${version}`);
    }

    const entry = this.entryFor(keyId);
    if (entry === undefined) {
      throw new SessionTokenError('unknown-key', 'session token was signed by an unknown key');
    }

    const signatureBytes = decodeCanonicalBase64Url(signature);
    if (signatureBytes === null) {
      throw new SessionTokenError('bad-signature', 'session token signature is not canonical');
    }

    let valid: boolean;
    try {
      valid = await crypto.subtle.verify(
        'HMAC',
        entry.key,
        signatureBytes,
        encoder.encode(`${version}.${keyId}.${payload}`),
      );
    } catch {
      throw new SessionTokenError('bad-signature', 'session token signature could not be verified');
    }
    if (!valid) {
      throw new SessionTokenError('bad-signature', 'session token signature is invalid');
    }

    const payloadBytes = decodeCanonicalBase64Url(payload);
    if (payloadBytes === null) {
      throw new SessionTokenError('malformed', 'session token payload is not canonical base64url');
    }

    let claims: unknown;
    try {
      claims = JSON.parse(decoder.decode(payloadBytes));
    } catch {
      throw new SessionTokenError('malformed', 'session token payload is not valid JSON');
    }
    if (typeof claims !== 'object' || claims === null) {
      throw new SessionTokenError('malformed', 'session token payload is not an object');
    }

    const parsed = claims as Partial<SessionClaims>;
    if (
      typeof parsed.gameId !== 'string' ||
      typeof parsed.branchId !== 'string' ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.issuedAt !== 'number' ||
      typeof parsed.expiresAt !== 'number'
    ) {
      throw new SessionTokenError('malformed', 'session token payload is missing required claims');
    }

    if (parsed.expiresAt <= now) {
      throw new SessionTokenError('expired', 'session token has expired');
    }
    if (parsed.issuedAt > now + 60_000) {
      throw new SessionTokenError('not-yet-valid', 'session token is not yet valid');
    }

    return {
      gameId: parsed.gameId,
      branchId: parsed.branchId,
      sessionId: parsed.sessionId,
      issuedAt: parsed.issuedAt,
      expiresAt: parsed.expiresAt,
    };
  }
}

/** Create a fresh, unguessable session identifier. */
export function newSessionId(): string {
  return crypto.randomUUID();
}

/** Create claims for a new session on a game. */
export function newSessionClaims(
  gameId: string,
  branchId: string,
  now: number = Date.now(),
): SessionClaims {
  return {
    gameId,
    branchId,
    sessionId: newSessionId(),
    issuedAt: now,
    expiresAt: now + SESSION_TOKEN_TTL_MS,
  };
}
