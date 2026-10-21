/**
 * Identifier generation.
 *
 * Every identifier is a short random string with a type prefix, so that a
 * game id, a branch id and a decision id can never be confused for one
 * another in a log line or a support ticket.
 *
 * The randomness comes from the platform CSPRNG. Identifiers are not secrets,
 * but they must not be guessable: a guessable game id would let a stranger
 * address a session that is not theirs.
 */

/** Returns `length` random hexadecimal characters. */
function randomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex.slice(0, length);
}

/** A new game identifier, e.g. `g_0f3c9a12b4d7`. */
export function newGameId(): string {
  return `g_${randomHex(12)}`;
}

/** A new branch identifier, e.g. `b_1a2b3c4d`. */
export function newBranchId(): string {
  return `b_${randomHex(8)}`;
}

/** A new decision identifier, e.g. `d_5e6f7a8b`. */
export function newDecisionId(): string {
  return `d_${randomHex(8)}`;
}
