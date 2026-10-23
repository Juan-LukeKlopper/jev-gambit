/**
 * The credential vault — a visitor's own provider key, held in memory only.
 *
 * The rules this module exists to enforce:
 *
 *  - the key is **never** written to `localStorage` or `sessionStorage`;
 *  - it is **never** placed in a URL;
 *  - it is **never** included in telemetry, a log line or an error message;
 *  - it is **never** part of `AppState`, so a serialised state snapshot can
 *    never contain it;
 *  - it is cleared on reload, because it lives in memory and nowhere else;
 *  - there is an explicit **Clear** control, so the player can drop it at
 *    any time.
 *
 * The vault is deliberately a *class* rather than a field on the state
 * object. The state object is spread, snapshotted and serialised; a class
 * instance held beside it is none of those things, and its contents are
 * unreachable from the state.
 *
 * The credential exists for the lifetime of one request on the wire. The
 * browser keeps it for the length of the browsing session so that every
 * request that needs it — creating a game, playing a move, branching — can
 * carry it, and the server holds it only for the duration of that request.
 */

import type { ProviderId, VisitorCredential } from '@jevs-gambit/contracts';

/**
 * The providers a visitor may bring their own key for.
 *
 * The contract excludes the mock from a visitor credential: the mock makes no
 * network call, so it has nothing for a key to authenticate against.
 */
export type CredentialProvider = Exclude<ProviderId, 'mock'>;

/** The shortest key the contract accepts. */
export const MIN_API_KEY_LENGTH = 8;

/** The longest key the contract accepts. */
export const MAX_API_KEY_LENGTH = 512;

/** The shortest account identifier the contract accepts. */
export const MIN_ACCOUNT_ID_LENGTH = 1;

/** The longest account identifier the contract accepts. */
export const MAX_ACCOUNT_ID_LENGTH = 64;

/**
 * Holds a visitor's BYOK credential in volatile memory only.
 *
 * The vault has no reference to any storage, no reference to the URL and no
 * reference to the state container: it is a box, and the only way in or out
 * is {@link set}, {@link get} and {@link clear}.
 */
export class CredentialVault {
  #credential: VisitorCredential | null = null;

  /** Put a credential in the vault, or take it out with `null`. */
  set(credential: VisitorCredential | null): void {
    this.#credential = credential;
  }

  /** The credential in the vault, if there is one. */
  get(): VisitorCredential | null {
    return this.#credential;
  }

  /** Forget the credential. This is the "Clear" control's whole effect. */
  clear(): void {
    this.#credential = null;
  }

  /** Whether a credential is held. */
  get has(): boolean {
    return this.#credential !== null;
  }
}

/** What is wrong with a credential the player typed. */
export interface CredentialProblem {
  /** Which field the problem is about. */
  readonly field: 'apiKey' | 'accountId';
  /** What the player should do about it. */
  readonly message: string;
}

/**
 * Checks the shape of a credential before it is sent.
 *
 * The contract is the authority — `apiKey` is 8 to 512 characters and
 * `accountId` is 1 to 64 — but the check happens here so that a key the
 * server would certainly refuse never leaves the browser, and so that the
 * player is told what is wrong before anything is sent.
 *
 * An account identifier is only required by the providers whose descriptor
 * says `requiresAccountId`; for every other provider an account identifier
 * that was typed is still length-checked, because it would be sent.
 */
export function validateCredential(
  input: { readonly apiKey: string; readonly accountId?: string | undefined },
  requiresAccountId: boolean,
): CredentialProblem | null {
  const apiKey = input.apiKey.trim();
  if (apiKey.length < MIN_API_KEY_LENGTH) {
    return {
      field: 'apiKey',
      message: `The key must be at least ${MIN_API_KEY_LENGTH} characters long.`,
    };
  }
  if (apiKey.length > MAX_API_KEY_LENGTH) {
    return {
      field: 'apiKey',
      message: `The key must be at most ${MAX_API_KEY_LENGTH} characters long.`,
    };
  }

  const accountId = input.accountId?.trim() ?? '';
  if (requiresAccountId && accountId.length < MIN_ACCOUNT_ID_LENGTH) {
    return {
      field: 'accountId',
      message: 'This provider also needs an account identifier.',
    };
  }
  if (accountId.length > MAX_ACCOUNT_ID_LENGTH) {
    return {
      field: 'accountId',
      message: `The account identifier must be at most ${MAX_ACCOUNT_ID_LENGTH} characters long.`,
    };
  }

  return null;
}

/**
 * Builds the credential to send, from what the player typed.
 *
 * The key is trimmed, because a pasted key often carries a stray newline,
 * and an empty account identifier is left out entirely rather than sent as
 * an empty string.
 */
export function buildCredential(
  provider: CredentialProvider,
  input: { readonly apiKey: string; readonly accountId?: string | undefined },
): VisitorCredential {
  const accountId = input.accountId?.trim() ?? '';
  return {
    provider,
    apiKey: input.apiKey.trim(),
    ...(accountId === '' ? {} : { accountId }),
  };
}

/**
 * The credential to send with a request, if there is one for this provider.
 *
 * A credential names the provider it was issued for, and a visitor's key
 * must never reach a provider that did not issue it. So the credential is
 * only ever attached to a request for **its own** provider.
 */
export function credentialFor(
  vault: CredentialVault,
  provider: ProviderId,
): VisitorCredential | undefined {
  const credential = vault.get();
  if (credential?.provider !== provider) {
    return undefined;
  }
  return credential;
}
