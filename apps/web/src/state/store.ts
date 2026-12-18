/**
 * The application's state container.
 *
 * One immutable state object, one `setState`, and a list of subscribers. The
 * store holds no secrets beyond the session token the server issued, and it
 * never writes anything to the console.
 */

import type {
  Alternative,
  Color,
  DecisionSummary,
  GameStatus,
  JevStyle,
  LegalMove,
  PlayedMove,
  ProviderDescriptor,
  ProviderId,
  Square,
} from '@jevs-gambit/contracts';

import type { BranchTokens } from './branch-tokens.js';
import type { PlayMode } from './providers.js';
import type { TimelineEntry } from './timeline.js';

/** What the application is doing. */
export type Phase =
  /** The landing screen; no game exists yet. */
  | 'landing'
  /** A game is being created. */
  | 'creating'
  /** A game is in progress. */
  | 'playing'
  /** The game has finished. */
  | 'over';

/** Everything the interface needs to know. */
export interface AppState {
  readonly phase: Phase;
  readonly provider: ProviderId;
  /** Whether the deployment or the player pays for the decisions. */
  readonly playMode: PlayMode;
  /** How Jev has been asked to play this game. */
  readonly style: JevStyle;
  readonly humanColor: Color;
  readonly gameId: string | null;
  readonly branchId: string | null;
  readonly sessionToken: string | null;
  /**
   * The session token of every branch of the game.
   *
   * A token is scoped to one branch, so the client keeps one per branch
   * (contract §4). Branching adds a token and keeps the old one, so the
   * mainline stays reachable.
   */
  readonly branchTokens: BranchTokens;
  /** The authoritative position, as FEN. */
  readonly fen: string;
  readonly turn: Color;
  /** The server's legal move set. Always the one that counts. */
  readonly legalMoves: readonly LegalMove[];
  readonly history: readonly PlayedMove[];
  readonly status: GameStatus;
  /** The square the player has selected, if any. */
  readonly selected: Square | null;
  /** A request is in flight; the board must not accept input. */
  readonly pending: boolean;
  /** The model is choosing a move. */
  readonly thinking: boolean;
  /** A readable failure message, if the last attempt failed. */
  readonly error: string | null;
  /** A readable failure message for the timeline panel. */
  readonly timelineError: string | null;
  /** A note for the landing screen. */
  readonly landingNote: string | null;
  /** The model's last decision, for the panel. */
  readonly decision: DecisionSummary | null;
  /** The alternatives the model considered but did not play. */
  readonly alternatives: readonly Alternative[];
  /** The square the keyboard cursor is on. */
  readonly cursor: Square;
  /** Every provider this deployment offers, as the server describes them. */
  readonly providers: readonly ProviderDescriptor[];
  /** True when the deployment holds no billable credential of its own. */
  readonly demoMode: boolean;
  /** The alternate timeline, mainline first. */
  readonly branches: readonly TimelineEntry[];
  /** The branch the player is looking at. */
  readonly activeBranchId: string | null;
  /** The alternative the player is previewing on the board, if any. */
  readonly previewedMoveId: string | null;
  /** True when the side to move is in check. */
  readonly inCheck: boolean;
  /** The model's own last move, for the timeline's attribution. */
  readonly lastModelMove: PlayedMove | null;
}

/** A subscriber of state changes. */
export type Listener = (state: AppState) => void;

/** The state a fresh application starts in. */
export function initialState(): AppState {
  return {
    phase: 'landing',
    provider: 'jev',
    playMode: 'sponsored',
    style: 'balanced',
    humanColor: 'white',
    gameId: null,
    branchId: null,
    sessionToken: null,
    branchTokens: {},
    fen: '',
    turn: 'white',
    legalMoves: [],
    history: [],
    status: { over: false, claimable: { threefoldRepetition: false, fiftyMoveRule: false } },
    selected: null,
    pending: false,
    thinking: false,
    error: null,
    timelineError: null,
    landingNote: null,
    decision: null,
    alternatives: [],
    cursor: 'e1',
    providers: [],
    demoMode: false,
    branches: [],
    activeBranchId: null,
    previewedMoveId: null,
    inCheck: false,
    lastModelMove: null,
  };
}

/** A tiny, typed, observable state container. */
export class Store {
  #state: AppState = initialState();
  readonly #listeners = new Set<Listener>();

  /** The current state. */
  getState(): AppState {
    return this.#state;
  }

  /** Merge a patch into the state and notify the subscribers. */
  setState(patch: Partial<AppState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) {
      listener(this.#state);
    }
  }

  /** Subscribe to state changes. Returns a function that unsubscribes. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
