/**
 * What is kept on the device, and what is not.
 *
 * The game is server-authoritative: the browser holds no position, no rules
 * and no secret that the server would have to trust. What it keeps is
 * small and deliberate:
 *
 * | What                       | Where                | Why |
 * | -------------------------- | -------------------- | --- |
 * | `gameId`, `branchId`       | `localStorage`       | non-sensitive identifiers, so the app can say "your game is still here" |
 * | the branch tree            | `localStorage`       | non-sensitive metadata (identifiers, ply, SAN), so a reload on a branch still shows the timeline |
 * | the session tokens         | **memory**, by default | a token is a bearer credential; one in `localStorage` outlives the browser |
 * | the session tokens         | `sessionStorage`, behind an explicit opt-in | "keep me signed in on this tab" — cleared when the tab closes |
 * | the BYOK credential        | **nowhere**          | it exists for the lifetime of one request and is never persisted |
 *
 * The last row is the important one. There is no function in this module
 * that writes a credential, and the credential never reaches this module
 * at all: the vault keeps it in memory and this module never sees it.
 */

import { JEV_STYLES } from '@jevs-gambit/contracts';
import type { Color, JevStyle, ProviderId } from '@jevs-gambit/contracts';

/** The provider identifiers the contract accepts. */
const PROVIDER_IDS: readonly ProviderId[] = ['jev', 'clef', 'openai', 'mock'];

/** Whether `value` is a provider the contract accepts. */
function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

/** Whether `value` is a play style the contract accepts. */
export function isJevStyle(value: unknown): value is JevStyle {
  return typeof value === 'string' && (JEV_STYLES as readonly string[]).includes(value);
}

import type { BranchFacts } from './timeline.js';
import type { BranchTokens } from './branch-tokens.js';

/** The storage the browser offers: `localStorage` and `sessionStorage`. */
export interface KeyValueStorage {
  /** Reads a value, or `null` when there is none. */
  getItem(key: string): string | null;
  /** Writes a value. */
  setItem(key: string, value: string): void;
  /** Removes a value. */
  removeItem(key: string): void;
}

/** The key the saved game is kept under. */
export const SAVED_GAME_KEY = 'jevs-gambit:game';

/** The key the session tokens are kept under, when the player opted in. */
export const SESSION_TOKENS_KEY = 'jevs-gambit:session-tokens';

/** The key that records the "keep me signed in on this tab" choice. */
export const KEEP_SIGNED_IN_KEY = 'jevs-gambit:keep-signed-in';

/** What is saved about the current game. */
export interface SavedGame {
  /** The server's identifier for the game. */
  readonly gameId: string;
  /** The branch the player was on. */
  readonly branchId: string;
  /**
   * The provider the game was played against.
   *
   * The game-state response does not name the provider, so without this
   * the interface could not say who it was playing after a reload — and it
   * must never guess. It is a public identifier, not a secret.
   */
  readonly provider: ProviderId;
  /**
   * The side the player was playing.
   *
   * The game-state response does not name it either, and it decides which
   * side the player may move.
   */
  readonly humanColor: Color;
  /** The play style the game was created with. */
  readonly style: JevStyle;
  /** Every branch the player has opened, so the timeline survives a reload. */
  readonly branches: readonly BranchFacts[];
}

/**
 * The browser's local storage, or `null` when it cannot be used.
 *
 * Some browsers refuse `localStorage` entirely (private windows, blocked
 * third-party contexts). The application must work without it, so every
 * use of a storage goes through this.
 */
export function browserLocalStorage(): KeyValueStorage | null {
  return safeStorage(() => globalThis.localStorage);
}

/**
 * The browser's session storage, or `null` when it cannot be used.
 */
export function browserSessionStorage(): KeyValueStorage | null {
  return safeStorage(() => globalThis.sessionStorage);
}

/** Reads a storage, or gives up quietly when the browser refuses. */
function safeStorage(read: () => Storage | undefined): KeyValueStorage | null {
  try {
    const storage = read();
    if (storage === undefined) {
      return null;
    }
    // Touch it: some browsers only throw on use, not on access.
    storage.getItem(SAVED_GAME_KEY);
    return storage;
  } catch {
    return null;
  }
}

/** Reads the saved game, or `null` when there is none to read. */
export function loadSavedGame(storage: KeyValueStorage | null): SavedGame | null {
  if (storage === null) {
    return null;
  }
  const raw = storage.getItem(SAVED_GAME_KEY);
  if (raw === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const gameId = record.gameId;
  const branchId = record.branchId;
  if (typeof gameId !== 'string' || gameId === '' || typeof branchId !== 'string') {
    return null;
  }
  const provider = record.provider;
  const humanColor = record.humanColor;
  const branches = readBranches(record.branches);
  // A missing or mistyped provider is an unreadable record, not a guess: the
  // interface must never attribute a save to a provider that did not play.
  if (typeof provider !== 'string' || !isProviderId(provider)) {
    return null;
  }
  return {
    gameId,
    branchId,
    provider,
    humanColor: humanColor === 'black' ? 'black' : 'white',
    // Old saves predate styles, and an unknown style falls back to the
    // balanced default rather than discarding the whole record.
    style: isJevStyle(record.style) ? record.style : 'balanced',
    branches,
  };
}

/** Reads the branch list out of the saved record. */
function readBranches(value: unknown): readonly BranchFacts[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const branches: BranchFacts[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const branchId = record.branchId;
    if (typeof branchId !== 'string' || branchId === '') {
      continue;
    }
    const parentBranchId = record.parentBranchId;
    const ply = record.ply;
    const san = record.san;
    branches.push({
      branchId,
      parentBranchId: typeof parentBranchId === 'string' ? parentBranchId : null,
      ply: typeof ply === 'number' && Number.isFinite(ply) ? ply : 0,
      san: typeof san === 'string' ? san : null,
    });
  }
  return branches;
}

/**
 * Saves the game.
 *
 * Only non-sensitive metadata goes in: identifiers, ply counts and SANs.
 * No token, no key, no position.
 */
export function saveSavedGame(storage: KeyValueStorage | null, saved: SavedGame): void {
  if (storage === null) {
    return;
  }
  const record = {
    gameId: saved.gameId,
    branchId: saved.branchId,
    provider: saved.provider,
    humanColor: saved.humanColor,
    style: saved.style,
    branches: saved.branches.map((branch) => ({
      branchId: branch.branchId,
      parentBranchId: branch.parentBranchId,
      ply: branch.ply,
      san: branch.san,
    })),
  };
  try {
    storage.setItem(SAVED_GAME_KEY, JSON.stringify(record));
  } catch {
    // A storage that refuses to write is a storage the app can live without.
  }
}

/** Forgets the saved game. */
export function clearSavedGame(storage: KeyValueStorage | null): void {
  if (storage === null) {
    return;
  }
  try {
    storage.removeItem(SAVED_GAME_KEY);
  } catch {
    // Nothing to do: the record cannot be removed, so it cannot be trusted
    // either, and the restore path treats an unreadable record as absent.
  }
}

/**
 * Reads the session tokens, or `null` when the player did not opt in.
 *
 * The tokens are a bearer credential. They are only here because the
 * player asked for them to be kept, and `sessionStorage` is per tab: they
 * go when the tab goes.
 */
export function loadSessionTokens(storage: KeyValueStorage | null): BranchTokens | null {
  if (storage === null) {
    return null;
  }
  const raw = storage.getItem(SESSION_TOKENS_KEY);
  if (raw === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const tokens: Record<string, string> = {};
  for (const [branchId, token] of Object.entries(record)) {
    if (typeof token === 'string' && token !== '') {
      tokens[branchId] = token;
    }
  }
  return Object.keys(tokens).length === 0 ? null : tokens;
}

/** Saves the session tokens, for the tab that asked to be remembered. */
export function saveSessionTokens(storage: KeyValueStorage | null, tokens: BranchTokens): void {
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(SESSION_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // A storage that refuses to write is a storage the app can live without.
  }
}

/** Forgets the session tokens. */
export function clearSessionTokens(storage: KeyValueStorage | null): void {
  if (storage === null) {
    return;
  }
  try {
    storage.removeItem(SESSION_TOKENS_KEY);
  } catch {
    // As above: nothing to do.
  }
}

/** Whether the player asked to be remembered on this tab. */
export function loadKeepSignedIn(storage: KeyValueStorage | null): boolean {
  if (storage === null) {
    return false;
  }
  try {
    return storage.getItem(KEEP_SIGNED_IN_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Records — or forgets — the player's choice to be remembered on this tab. */
export function saveKeepSignedIn(storage: KeyValueStorage | null, keep: boolean): void {
  if (storage === null) {
    return;
  }
  try {
    if (keep) {
      storage.setItem(KEEP_SIGNED_IN_KEY, 'true');
    } else {
      storage.removeItem(KEEP_SIGNED_IN_KEY);
    }
  } catch {
    // As above: nothing to do.
  }
}
