/**
 * The per-branch session-token map.
 *
 * A session token is scoped to **one branch** of **one game**. The token
 * the client holds for the mainline opens the mainline and nothing else;
 * a branch gets a token of its own when it is created.
 *
 * The branch token names the *same session* as the token that asked for the
 * branch, so both lines stay reachable at the same time - but each needs
 * its own token, and every request must carry the token for the branch it
 * addresses.
 *
 * This module is pure: it manipulates a plain record and hands it back.
 * The record lives in `AppState` (contract §4), which means the application
 * can see which branch it is on and which token belongs to it without
 * reaching into a private field.
 */

/** The tokens of one game, keyed by branch. */
export type BranchTokens = Readonly<Record<string, string>>;

/** The branch identifier of the mainline. */
export const MAINLINE_BRANCH_ID = 'main';

/**
 * Stores a token for a branch, keeping every other branch's token.
 *
 * Branching never throws a token away: the mainline's token is what opens
 * the mainline after the player has walked down a branch, and losing it
 * would strand the player there.
 */
export function withToken(tokens: BranchTokens, branchId: string, token: string): BranchTokens {
  return { ...tokens, [branchId]: token };
}

/**
 * The token for a branch, or `null` when there is none.
 *
 * A branch whose token is not held cannot be opened - the server scopes a
 * token to a branch, so there is nothing to send. The interface says so
 * rather than failing silently.
 */
export function tokenFor(tokens: BranchTokens, branchId: string): string | null {
  const token = tokens[branchId];
  return token ?? null;
}

/** Whether a token is held for a branch. */
export function hasToken(tokens: BranchTokens, branchId: string): boolean {
  return tokenFor(tokens, branchId) !== null;
}

/** Forgets one branch's token, keeping the rest. */
export function withoutToken(tokens: BranchTokens, branchId: string): BranchTokens {
  const { [branchId]: _removed, ...rest } = tokens;
  return rest;
}

/** Every branch that has a token, with the token. */
export function tokenEntries(tokens: BranchTokens): readonly (readonly [string, string])[] {
  return Object.entries(tokens);
}

/**
 * The branch a token belongs to.
 *
 * A token is `v1.<key id>.<payload>.<signature>`; the payload is the
 * signed claims, and it names the branch the token is scoped to. The
 * signature is **not** checked here - only the server can do that - but the
 * claims are enough to say which branch a token opens, which is what the
 * client needs when it is restoring a session from storage.
 *
 * A token that cannot be read yields `null`: it is not the client's job to
 * decide whether a token is genuine, only to avoid using it for the wrong
 * branch.
 */
export function branchIdOfToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length < 4) {
    return null;
  }
  const payload = parts[2];
  if (payload === undefined) {
    return null;
  }
  try {
    const decoded = atob(base64UrlToBase64(payload));
    const claims: unknown = JSON.parse(decoded);
    if (typeof claims !== 'object' || claims === null) {
      return null;
    }
    const branchId = (claims as { readonly branchId?: unknown }).branchId;
    return typeof branchId === 'string' ? branchId : null;
  } catch {
    return null;
  }
}

/** Turns the URL-safe base64 of a token payload into ordinary base64. */
function base64UrlToBase64(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = padded.length % 4;
  if (remainder === 0) {
    return padded;
  }
  return padded + '='.repeat(4 - remainder);
}
