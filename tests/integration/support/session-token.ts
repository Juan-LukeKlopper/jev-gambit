/**
 * Tampering with a session token.
 *
 * A session token is `{v, kid, payload, sig}`: a version, the identifier of
 * the key that signed it, the claims, and the signature. These helpers take a
 * token the server minted and break it in one specific way, so a test can say
 * exactly what it forged.
 *
 * The signature is flipped in the middle rather than at the end: the last
 * base64url character of a 32-byte HMAC carries two bits that are not part
 * of the signature, so changing it would leave a valid token.
 */

/** The parts of a session token. */
export interface TokenParts {
  readonly version: string;
  readonly keyId: string;
  readonly payload: string;
  readonly signature: string;
}

/** Split a session token into its parts. */
export function parseToken(token: string): TokenParts {
  const parts = token.split('.');
  const [version, keyId, payload, signature] = parts;
  if (parts.length !== 4 || version === undefined || keyId === undefined) {
    throw new Error(`not a session token: ${token}`);
  }
  if (payload === undefined || signature === undefined) {
    throw new Error(`not a session token: ${token}`);
  }
  return { version, keyId, payload, signature };
}

/** The claims carried inside a session token. */
export interface TokenClaims {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

/**
 * Read the claims out of a session token.
 *
 * The signature is not checked here — this is for asserting *which* session a
 * token names, not for trusting it.
 */
export function readTokenClaims(token: string): TokenClaims {
  const parts = parseToken(token);
  const decoded = atob(parts.payload.replace(/-/g, '+').replace(/_/g, '/'));
  const parsed: unknown = JSON.parse(decoded) as unknown;
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('session token payload is not an object');
  }
  const record = parsed as Record<string, unknown>;
  const gameId = record.gameId;
  const branchId = record.branchId;
  const sessionId = record.sessionId;
  const issuedAt = record.issuedAt;
  const expiresAt = record.expiresAt;
  if (
    typeof gameId !== 'string' ||
    typeof branchId !== 'string' ||
    typeof sessionId !== 'string' ||
    typeof issuedAt !== 'number' ||
    typeof expiresAt !== 'number'
  ) {
    throw new Error('session token payload is missing required claims');
  }
  return { gameId, branchId, sessionId, issuedAt, expiresAt };
}

/** The session identifier a token names. */
export function sessionIdOf(token: string): string {
  return readTokenClaims(token).sessionId;
}

/** Change one character of a string, leaving the length alone. */
export function flipCharacter(value: string, index: number): string {
  if (value.length === 0) {
    throw new Error('cannot flip a character of an empty string');
  }
  const position = ((index % value.length) + value.length) % value.length;
  const original = value.charAt(position);
  const replacement = original === 'A' ? 'B' : 'A';
  return value.slice(0, position) + replacement + value.slice(position + 1);
}

/** A token whose signature has been altered. */
export function forgeSignature(token: string): string {
  const parts = parseToken(token);
  const signature = flipCharacter(parts.signature, 5);
  return [parts.version, parts.keyId, parts.payload, signature].join('.');
}

/** A token whose claims have been altered. */
export function forgePayload(token: string): string {
  const parts = parseToken(token);
  const payload = flipCharacter(parts.payload, 3);
  return [parts.version, parts.keyId, payload, parts.signature].join('.');
}

/** A token that claims to have been signed by a key this deployment does not have. */
export function forgeKeyId(token: string, keyId = 'k-does-not-exist'): string {
  const parts = parseToken(token);
  return [parts.version, keyId, parts.payload, parts.signature].join('.');
}

/** A token that is not a token at all. */
export function forgeGarbage(length = 64): string {
  return 'v1.k1.' + 'A'.repeat(Math.max(1, length - 6));
}
