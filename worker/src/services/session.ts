/**
 * Signed session tokens, as the application uses them.
 *
 * The keyring is built once per environment and kept. The token itself is
 * minted and verified here so that the same rules are applied everywhere:
 *
 *  - a token is bound to one game, one branch and one browser session;
 *  - rotating a token keeps the session, changes the branch and moves the
 *    expiry forward;
 *  - a token is never logged, never stored and never returned to the client
 *    except as the `sessionToken` field of a response.
 */

import { SESSION_TOKEN_TTL_MS, SigningKeyring, type SessionClaims } from '../security/index.js';
import type { WorkerEnv } from '../env.js';

/** The claims a token is minted from. */
export interface SessionTokenParams {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionId: string;
}

/** Minting and verification of session tokens. */
export interface SessionTokens {
  /** Verifies a token and returns its claims. */
  verify(token: string): Promise<SessionClaims>;
  /** Mints a token for a game, a branch and a session. */
  mint(params: SessionTokenParams, now?: number): Promise<string>;
  /** Mints a token that keeps the session but moves to another branch. */
  mintForBranch(claims: SessionClaims, branchId: string, now?: number): Promise<string>;
}

const keyrings = new WeakMap<object, Promise<SigningKeyring>>();

/** The keyring for an environment, built on first use. */
function keyringFor(env: WorkerEnv): Promise<SigningKeyring> {
  const existing = keyrings.get(env);
  if (existing !== undefined) {
    return existing;
  }
  const created = SigningKeyring.fromEnv(env);
  // A failed build is a configuration error, not a transient one: drop the
  // cached rejection so a later request can try again after a fix.
  created.catch(() => {
    keyrings.delete(env);
  });
  keyrings.set(env, created);
  return created;
}

/** Creates the token service for an environment. */
export function createSessionTokens(env: WorkerEnv): SessionTokens {
  return {
    async verify(token: string): Promise<SessionClaims> {
      const keyring = await keyringFor(env);
      return keyring.verify(token);
    },

    async mint(params: SessionTokenParams, now: number = Date.now()): Promise<string> {
      const keyring = await keyringFor(env);
      return keyring.sign({
        gameId: params.gameId,
        branchId: params.branchId,
        sessionId: params.sessionId,
        issuedAt: now,
        expiresAt: now + SESSION_TOKEN_TTL_MS,
      });
    },

    async mintForBranch(
      claims: SessionClaims,
      branchId: string,
      now: number = Date.now(),
    ): Promise<string> {
      const keyring = await keyringFor(env);
      return keyring.sign({
        gameId: claims.gameId,
        branchId,
        sessionId: claims.sessionId,
        issuedAt: now,
        expiresAt: now + SESSION_TOKEN_TTL_MS,
      });
    },
  };
}
