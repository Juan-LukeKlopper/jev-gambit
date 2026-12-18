/**
 * The application.
 *
 * This is where the pieces meet: the API client, the state container, the
 * board scene and the DOM interface. It owns the rules of engagement —
 *
 *  - the server is authoritative for the position and for the legal moves;
 *  - input is locked while a request is in flight, and unlocked when it
 *    finishes, whether it succeeded or failed;
 *  - a failed move can be retried with the same idempotency key, so the
 *    server can recognise it as the same attempt;
 *  - a session token is scoped to one branch, so the client keeps one per
 *    branch and every request uses the token of the branch it addresses;
 *  - a visitor's own provider key lives in a memory-only vault and is
 *    never part of the state.
 */

import Phaser from 'phaser';
import { createGame } from '@jevs-gambit/chess-core';
import type { ChessGame } from '@jevs-gambit/chess-core';
import type {
  Color,
  JevStyle,
  LegalMove,
  MoveResponse,
  PlayedMove,
  PromotionPiece,
  ProviderId,
  Square,
} from '@jevs-gambit/contracts';

import { newIdempotencyKey } from './api/client.js';
import type { GambitApi } from './api/gambit-api.js';
import { describeApiError, isApiError } from './api/errors.js';
import { BoardScene } from './game/board.js';
import type { MoveHint } from './game/board.js';
import { buildHighlightMap, reconcileLegalMoves } from './game/legality.js';
import type { HighlightMap } from './game/legality.js';
import { formatLastMove } from './game/format.js';
import { classifyClick } from './game/interaction.js';
import { parseFenBoard, squaresOfColor } from './game/position.js';
import { MAINLINE_BRANCH_ID, tokenFor, withToken } from './state/branch-tokens.js';
import { buildCredential, credentialFor } from './state/credentials.js';
import type { CredentialVault } from './state/credentials.js';
import { exportPgn, pgnFileName } from './state/pgn.js';
import {
  browserLocalStorage,
  browserSessionStorage,
  clearSavedGame,
  clearSessionTokens,
  loadKeepSignedIn,
  loadSavedGame,
  loadSessionTokens,
  saveKeepSignedIn,
  saveSavedGame,
  saveSessionTokens,
  type KeyValueStorage,
} from './state/persistence.js';
import { buildCatalogue, findProvider } from './state/providers.js';
import type { PlayOption } from './state/providers.js';
import type { Store } from './state/store.js';
import type { AppState } from './state/store.js';
import { buildTimeline, type BranchFacts } from './state/timeline.js';
import { attributionFor, type Attribution } from './ui/attribution.js';
import type { BoardMirror } from './ui/board-a11y.js';
import type { LandingScreen } from './ui/landing.js';
import type { Panels } from './ui/panels.js';
import { PromotionDialog } from './ui/promotion.js';
import { providerStatusLine } from './ui/status.js';
import { arrowSpecsForDecision, decisionView } from './ui/timeline/index.js';
import type { TimelineDecisionView, TimelinePanel } from './ui/timeline/index.js';
import { describeGameOver, WinScreen } from './ui/win-screen.js';

/** How the application is configured. */
export interface AppOptions {
  readonly api: GambitApi;
  readonly store: Store;
  readonly panels: Panels;
  readonly mirror: BoardMirror;
  readonly landing: LandingScreen;
  readonly timeline: TimelinePanel;
  readonly vault: CredentialVault;
  /** The element the promotion dialog lives in. */
  readonly promotionRoot: HTMLElement;
  /** The id of the element the board canvas is mounted in. */
  readonly canvasParent: string;
  /** The badge that marks a check on the board. */
  readonly checkBadge: HTMLElement;
  /** Where the non-sensitive game metadata is kept. */
  readonly localStorage?: KeyValueStorage | null;
  /** Where the session tokens are kept, behind the player's opt-in. */
  readonly sessionStorage?: KeyValueStorage | null;
  /** The end-of-game dialog; created on document.body when omitted. */
  readonly winScreen?: WinScreen;
}

/** A move waiting to be sent, remembered so a retry can reuse its key. */
interface PendingMove {
  readonly signature: string;
  readonly key: string;
  readonly from: Square;
  readonly to: Square;
  readonly promotion: PromotionPiece | undefined;
}

/** A branch waiting to be created, remembered so a retry can reuse its key. */
interface PendingBranch {
  readonly signature: string;
  readonly key: string;
  readonly moveId: string;
}

/** How many times the client asks the server whether it is our turn yet. */
const SYNC_ATTEMPTS = 6;

export class JevsGambitApp {
  readonly #api: GambitApi;
  readonly #store: Store;
  readonly #panels: Panels;
  readonly #mirror: BoardMirror;
  readonly #landing: LandingScreen;
  readonly #timeline: TimelinePanel;
  readonly #vault: CredentialVault;
  readonly #canvasParent: string;
  readonly #checkBadge: HTMLElement;
  readonly #localStorage: KeyValueStorage | null;
  readonly #sessionStorage: KeyValueStorage | null;
  readonly #winScreen: WinScreen;

  #game: Phaser.Game | null = null;
  #scene: BoardScene | null = null;
  #sceneReady = false;
  #animating = false;
  #lastFen = '';
  /** The game:branch whose win screen has already been decided. */
  #winScreenKey: string | null = null;
  /** Whether the win screen has been shown for the current game:branch. */
  #winScreenShown = false;
  #localGame: ChessGame = createGame();
  #highlights: HighlightMap = new Map();
  #pendingMove: PendingMove | null = null;
  #pendingBranch: PendingBranch | null = null;
  #promotionCandidates: readonly LegalMove[] = [];
  /** The ply at which the last decision was taken. */
  #decisionPly = 0;
  /** The facts about every branch the player has opened. */
  #branchFacts: readonly BranchFacts[] = [];
  /** Whether the player asked to be remembered on this tab. */
  #keepSignedIn = false;

  constructor(options: AppOptions) {
    this.#api = options.api;
    this.#store = options.store;
    this.#panels = options.panels;
    this.#mirror = options.mirror;
    this.#landing = options.landing;
    this.#timeline = options.timeline;
    this.#vault = options.vault;
    this.#canvasParent = options.canvasParent;
    this.#checkBadge = options.checkBadge;
    this.#localStorage = options.localStorage ?? browserLocalStorage();
    this.#sessionStorage = options.sessionStorage ?? browserSessionStorage();

    this.#promotion = new PromotionDialog(options.promotionRoot, {
      onChoose: (piece) => {
        this.#choosePromotion(piece);
        this.#focusBoardIfFocusLost();
      },
      onCancel: () => {
        this.#promotionCandidates = [];
        this.#focusBoardIfFocusLost();
      },
    });

    this.#winScreen =
      options.winScreen ??
      new WinScreen({
        onPlayAgain: () => {
          void this.newGame();
        },
        onReview: () => {
          this.#focusBoardForReview();
        },
      });

    this.#keepSignedIn = loadKeepSignedIn(this.#sessionStorage);

    this.#store.subscribe((state) => {
      this.#onStateChanged(state);
    });
  }

  readonly #promotion: PromotionDialog;

  /**
   * Create the Phaser game and wire the board scene to the application.
   *
   * The scene is created here rather than by the game, so that the
   * application can listen to it before it boots. A scene starts drawing as
   * soon as the game is ready, which can happen before the game has even
   * returned from its constructor.
   */
  mount(): void {
    const boardScene = new BoardScene({
      onReady: () => {
        this.#sceneReady = true;
        this.#applyToScene();
      },
      onTap: (square: Square) => {
        this.handleSquareActivated(square);
      },
      onDrop: (from: Square, to: Square) => {
        this.#handleDrop(from, to);
      },
    });
    this.#scene = boardScene;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      banner: false,
      backgroundColor: '#1b1b21',
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        parent: this.#canvasParent,
        width: 640,
        height: 640,
        expandParent: false,
      },
      scene: [boardScene],
    });
    this.#game = game;
  }

  /**
   * Measure the board again.
   *
   * The board is created while the landing screen is on show, and a hidden
   * element has no size at all. The scale manager is asked to look again
   * once the board is actually on screen.
   */
  refreshViewport(): void {
    const scale = this.#game?.scale;
    if (scale === undefined) {
      return;
    }
    // The parent size is cached, so it has to be measured again before the
    // scale manager works out the new display size.
    scale.getParentBounds();
    scale.refresh();
  }

  // ── Boot ─────────────────────────────────────────────────────────────────

  /**
   * Ask the deployment what it can serve, then restore or offer a game.
   *
   * A reload never creates a game: it restores the one that was saved, if
   * the session token is still held, and says so plainly when it is not.
   */
  async boot(): Promise<void> {
    this.#store.setState({ phase: 'landing', pending: true, error: null });

    let providers;
    try {
      providers = await this.#api.providers();
    } catch (error) {
      this.#store.setState({
        pending: false,
        error: `This deployment could not be asked what it can serve: ${withFullStop(describeApiError(error))}`,
        landingNote: null,
      });
      return;
    }

    this.#store.setState({
      providers: providers.providers,
      demoMode: providers.demoMode,
      pending: false,
    });
    this.#chooseDefaultOption();

    await this.#restore();
  }

  /** Picks the option the landing screen starts on. */
  #chooseDefaultOption(): void {
    const state = this.#store.getState();
    const catalogue = buildCatalogue(state.providers, state.demoMode);
    const preferred =
      catalogue.options.find(
        (option) =>
          option.mode === 'sponsored' &&
          findProvider(state.providers, option.provider)?.billable === true,
      ) ?? catalogue.options[0];
    if (preferred === undefined) {
      return;
    }
    this.#selectOption(preferred);
  }

  /**
   * Reopen the game that was saved on this device, if it can be reopened.
   *
   * The token is a bearer credential and is only held in memory unless the
   * player asked to be remembered on this tab. Without it the game cannot
   * be reopened, and the interface says so rather than pretending the game
   * never existed — and it never creates a fresh game in its place.
   */
  async #restore(): Promise<void> {
    // The static BYOK build keeps no game across reloads: there is no server
    // session to reopen, and the page deliberately writes no game state or
    // credentials to browser storage.
    if (this.#api.mode === 'static') {
      return;
    }
    const saved = loadSavedGame(this.#localStorage);
    if (saved === null) {
      return;
    }
    const tokens = loadSessionTokens(this.#sessionStorage);
    const token = tokens === null ? null : tokenFor(tokens, saved.branchId);
    if (token === null || tokens === null) {
      this.#store.setState({
        landingNote:
          'A game from this browser is saved, but its session token was not kept, so it cannot be reopened. Start a new game to play.',
      });
      return;
    }

    try {
      const remote = await this.#api.gameState({
        gameId: saved.gameId,
        branchId: saved.branchId,
        sessionToken: token,
      });
      this.#branchFacts = saved.branches;
      this.#store.setState({
        phase: remote.status.over ? 'over' : 'playing',
        gameId: remote.gameId,
        branchId: remote.branchId,
        sessionToken: remote.sessionToken,
        branchTokens: withToken(tokens, remote.branchId, remote.sessionToken),
        provider: saved.provider,
        style: remote.style,
        humanColor: saved.humanColor,
        fen: remote.fen,
        turn: remote.turn,
        legalMoves: remote.legalMoves,
        history: remote.history,
        status: remote.status,
        decision: null,
        alternatives: [],
        lastModelMove: null,
        selected: null,
        pending: false,
        thinking: false,
        error: null,
        landingNote: null,
        branches: buildTimeline(saved.branches, remote.branchId),
        activeBranchId: remote.branchId,
        previewedMoveId: null,
      });
      this.#rebuildLocalGame(remote.fen, remote.legalMoves);
      // Keep the saved copy in step with the server's authoritative style.
      this.#persist();
    } catch (error) {
      clearSavedGame(this.#localStorage);
      clearSessionTokens(this.#sessionStorage);
      this.#store.setState({
        pending: false,
        error: null,
        landingNote: `Your saved game could not be reopened: ${withFullStop(describeApiError(error))} Nothing was created — start a new game when you are ready.`,
      });
    }
  }

  // ── The landing screen ───────────────────────────────────────────────────

  /** The player chose a way to play. */
  selectOption(optionId: string): void {
    const state = this.#store.getState();
    const catalogue = buildCatalogue(state.providers, state.demoMode);
    const option = catalogue.options.find((candidate) => candidate.id === optionId);
    if (option === undefined) {
      return;
    }
    this.#selectOption(option);
  }

  /** Applies a chosen option to the state. */
  #selectOption(option: PlayOption): void {
    this.#store.setState({
      provider: option.provider,
      playMode: option.mode,
      landingNote: null,
      error: null,
    });
  }

  /** The player chose a side. */
  selectColor(color: Color): void {
    this.#store.setState({ humanColor: color });
  }

  /** The player chose how Jev should play. */
  selectStyle(style: JevStyle): void {
    this.#store.setState({ style });
  }

  /**
   * The player offered a key.
   *
   * The key is checked for shape, handed to the memory-only vault and then
   * forgotten by the form: the browser keeps no copy of it, and the vault
   * is not part of the state, so no snapshot of the state can contain it.
   */
  submitKey(apiKey: string, accountId: string): void {
    const state = this.#store.getState();
    if (state.playMode !== 'byok') {
      return;
    }
    const provider = state.provider;
    if (provider === 'mock') {
      // The mock makes no network call, so it has nothing for a key to
      // authenticate against. The contract says so too: a visitor credential
      // never names the mock.
      return;
    }
    const credential = buildCredential(provider, {
      apiKey,
      ...(accountId === '' ? {} : { accountId }),
    });
    this.#vault.set(credential);
    this.#landing.clearKeyField();
    this.#store.setState({ error: null });
  }

  /** The player asked for the key to be forgotten. */
  clearKey(): void {
    this.#vault.clear();
    this.#landing.clearKeyField();
  }

  /** The player changed the "keep me signed in on this tab" choice. */
  setKeepSignedIn(keep: boolean): void {
    this.#keepSignedIn = keep;
    saveKeepSignedIn(this.#sessionStorage, keep);
    if (!keep) {
      clearSessionTokens(this.#sessionStorage);
    }
  }

  /** Go back to the landing screen and choose another opponent. */
  changeOpponent(): void {
    this.#store.setState({
      phase: 'landing',
      pending: false,
      thinking: false,
      error: null,
      landingNote: null,
    });
  }

  // ── Starting a game ──────────────────────────────────────────────────────

  /** Start a new game against the server. */
  async newGame(): Promise<void> {
    const state = this.#store.getState();
    if (state.pending) {
      return;
    }
    if (state.playMode === 'byok' && !this.#vault.has) {
      this.#store.setState({
        error: null,
        landingNote: 'Enter your key before starting the game.',
      });
      return;
    }

    this.#store.setState({
      phase: 'creating',
      pending: true,
      thinking: false,
      error: null,
      landingNote: null,
      selected: null,
    });

    const credential = credentialFor(this.#vault, state.provider);

    try {
      const created = await this.#api.createGame({
        provider: state.provider,
        humanColor: state.humanColor,
        style: state.style,
        ...(credential === undefined ? {} : { credential }),
      });

      this.#branchFacts = [{ branchId: created.branchId, parentBranchId: null, ply: 0, san: null }];
      this.#pendingMove = null;
      this.#pendingBranch = null;
      this.#decisionPly = 0;

      this.#store.setState({
        phase: 'playing',
        gameId: created.gameId,
        branchId: created.branchId,
        sessionToken: created.sessionToken,
        branchTokens: withToken({}, created.branchId, created.sessionToken),
        style: created.style,
        humanColor: created.humanColor,
        fen: created.fen,
        turn: created.turn,
        legalMoves: created.legalMoves,
        status: created.status,
        history: [],
        decision: null,
        alternatives: [],
        lastModelMove: null,
        selected: null,
        error: null,
        landingNote: null,
        pending: false,
        thinking: false,
        branches: buildTimeline(this.#branchFacts, created.branchId),
        activeBranchId: created.branchId,
        previewedMoveId: null,
      });

      this.#persist();
      await this.#syncFromServer(created.gameId, created.branchId, created.sessionToken);
    } catch (error) {
      this.#store.setState({
        phase: 'landing',
        pending: false,
        thinking: false,
        error: null,
        landingNote: this.#describeCreationFailure(error),
      });
    }
  }

  /**
   * What to say when a game could not be started.
   *
   * A provider that this deployment cannot serve is a first-class answer,
   * not a generic failure: the player is told what to do instead.
   */
  #describeCreationFailure(error: unknown): string {
    if (isApiError(error) && error.code === 'provider-not-configured') {
      return 'This deployment cannot serve that provider. Play the free demo instead, or bring your own key for a provider that accepts one.';
    }
    if (isApiError(error) && (error.code === 'unauthorized' || error.code === 'forbidden')) {
      return 'The provider refused the key. Check that it is correct and still active, or play the free demo instead.';
    }
    return `The game could not be started: ${withFullStop(describeApiError(error))}`;
  }

  /**
   * Read the authoritative state of the game.
   *
   * The response to `createGame` does not carry the move history, so the
   * history is always read back from the server. When the player plays
   * Black the server has already answered the first move by the time the
   * game is created, and this is where that move shows up.
   */
  async #syncFromServer(gameId: string, branchId: string, sessionToken: string): Promise<void> {
    const humanColor = this.#store.getState().humanColor;
    for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt += 1) {
      const remote = await this.#api.gameState({ gameId, branchId, sessionToken });
      this.#applyRemoteState(remote);
      if (remote.turn === humanColor) {
        return;
      }
      await wait(400);
    }
    throw new Error(
      'The server has not handed the turn to you yet. This deployment must play the opening move when the player is Black.',
    );
  }

  #applyRemoteState(remote: {
    readonly style: JevStyle;
    readonly fen: string;
    readonly turn: Color;
    readonly legalMoves: readonly LegalMove[];
    readonly history: readonly PlayedMove[];
    readonly status: AppState['status'];
    readonly sessionToken: string;
    readonly branchId: string;
  }): void {
    const state = this.#store.getState();
    this.#store.setState({
      style: remote.style,
      fen: remote.fen,
      turn: remote.turn,
      legalMoves: remote.legalMoves,
      history: remote.history,
      status: remote.status,
      sessionToken: remote.sessionToken,
      branchTokens: withToken(state.branchTokens, remote.branchId, remote.sessionToken),
      pending: false,
      thinking: false,
    });
    this.#rebuildLocalGame(remote.fen, remote.legalMoves);
  }

  /**
   * Rebuild the local game from the server's position.
   *
   * The browser keeps its own copy of the rules so it can describe a move
   * (a castling flag, an en passant flag) without asking the server. The
   * server's position is the one that counts: if the two legal move sets
   * disagree, the local copy is thrown away and rebuilt from the server's
   * FEN rather than being allowed to continue.
   */
  #rebuildLocalGame(fen: string, serverMoves: readonly LegalMove[]): void {
    if (fen === '') {
      return;
    }
    try {
      this.#localGame = createGame(fen);
    } catch {
      return;
    }
    const local = this.#localGame.legalMoves();
    reconcileLegalMoves(serverMoves, local);
    // Whether the side to move is in check is a fact about the position, so
    // it is worked out from the server's own FEN by the rules engine — it
    // is never guessed and never taken from anywhere else.
    this.#store.setState({ inCheck: this.#localGame.isCheck });
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** A square was activated, by pointer or by keyboard. */
  handleSquareActivated(square: Square): void {
    const state = this.#store.getState();
    if (state.pending || this.#animating || state.status.over || state.phase !== 'playing') {
      return;
    }
    const intent = classifyClick({
      selected: state.selected,
      clicked: square,
      highlights: this.#highlights,
      ownPieces: this.#ownPieces(state),
    });

    switch (intent.kind) {
      case 'select':
        this.#store.setState({ selected: intent.square });
        return;
      case 'deselect':
        this.#store.setState({ selected: null });
        return;
      case 'move': {
        const promotions = intent.moves.filter((move) => move.promotion !== undefined);
        if (promotions.length > 0) {
          this.#askForPromotion(intent.moves);
          return;
        }
        const move = intent.moves[0];
        if (move === undefined) {
          return;
        }
        void this.#submitMove(move.from, move.to, move.promotion);
        return;
      }
      case 'ignore':
        return;
    }
  }

  #handleDrop(from: Square, to: Square): void {
    const state = this.#store.getState();
    if (state.pending || this.#animating || state.status.over || state.phase !== 'playing') {
      return;
    }
    const candidates = this.#highlights.get(from)?.filter((move) => move.to === to) ?? [];
    if (candidates.length === 0) {
      return;
    }
    const promotions = candidates.filter((move) => move.promotion !== undefined);
    if (promotions.length > 0) {
      this.#askForPromotion(candidates);
      return;
    }
    const move = candidates[0];
    if (move === undefined) {
      return;
    }
    void this.#submitMove(move.from, move.to, move.promotion);
  }

  #askForPromotion(candidates: readonly LegalMove[]): void {
    const state = this.#store.getState();
    if (candidates.length === 0) {
      return;
    }
    this.#promotionCandidates = candidates;
    this.#promotion.open(state.humanColor);
  }

  #choosePromotion(piece: PromotionPiece): void {
    const candidates = this.#promotionCandidates;
    this.#promotionCandidates = [];
    const chosen = candidates.find((move) => move.promotion === piece);
    if (chosen === undefined) {
      return;
    }
    void this.#submitMove(chosen.from, chosen.to, chosen.promotion);
  }

  /** The keyboard cursor moved. */
  handleCursorMoved(square: Square): void {
    this.#store.setState({ cursor: square });
  }

  #ownPieces(state: AppState): Set<Square> {
    const board = parseFenBoard(state.fen);
    return squaresOfColor(board, state.humanColor);
  }

  // ── Playing a move ───────────────────────────────────────────────────────

  async #submitMove(
    from: Square,
    to: Square,
    promotion: PromotionPiece | undefined,
  ): Promise<void> {
    const state = this.#store.getState();
    if (state.pending || this.#animating || state.status.over) {
      return;
    }
    const { gameId, branchId } = state;
    if (gameId === null || branchId === null) {
      return;
    }
    const sessionToken = tokenFor(state.branchTokens, branchId);
    if (sessionToken === null) {
      this.#store.setState({
        error:
          'This branch cannot be played: its session token is not held in this tab. Go back to the mainline, or reload with "keep me signed in" turned on.',
      });
      return;
    }

    const preFen = state.fen;
    const preLegalMoves = state.legalMoves;
    const humanHint = this.#hintForLocalMove(state.legalMoves, from, to, promotion);
    const signature = `${from}${to}${promotion ?? ''}`;
    const key = this.#idempotencyKeyFor(signature, from, to, promotion);
    const credential = credentialFor(this.#vault, state.provider);

    this.#animating = true;
    this.#store.setState({
      pending: true,
      thinking: true,
      selected: null,
      error: null,
      timelineError: null,
    });

    try {
      // The human's piece starts moving straight away: the local rules copy
      // advances and the scene animation begins while the request is in
      // flight. Input stays locked through `pending` until the turn settles.
      try {
        this.#advanceLocalMove(from, to, promotion);
      } catch {
        // The local copy is rebuilt from the server response below; do not
        // let a drifted local position stop the move from being sent.
      }
      const humanAnimation = this.#animateHumanMove(humanHint);

      let outcome: Settled<MoveResponse>;
      try {
        const request = this.#api.submitMove({
          gameId,
          branchId,
          sessionToken,
          move: promotion === undefined ? { from, to } : { from, to, promotion },
          idempotencyKey: key,
          ...(credential === undefined ? {} : { credential }),
        });
        outcome = await settle(request);
      } catch (error) {
        outcome = { ok: false, error };
      }

      // Wait for the optimistic movement to land before either continuing
      // with the model's reply or restoring the pre-move board.
      await humanAnimation;

      if (!outcome.ok) {
        this.#rollbackMove(preFen, preLegalMoves, outcome.error);
        return;
      }

      const response = outcome.value;
      try {
        if (this.#scene !== null && this.#sceneReady) {
          await this.#animateModelReply(response);
        }
      } catch {
        // The authoritative position is reconciled below, so a failed tween
        // cannot leave the board showing the wrong pieces.
      }

      this.#pendingMove = null;
      this.#decisionPly = Math.max(0, response.ply - 1);
      const latest = this.#store.getState();
      this.#store.setState({
        phase: response.status.over ? 'over' : 'playing',
        gameId: response.gameId,
        branchId: response.branchId,
        sessionToken: response.sessionToken,
        branchTokens: withToken(latest.branchTokens, response.branchId, response.sessionToken),
        style: response.style,
        fen: response.fen,
        turn: response.turn,
        legalMoves: response.legalMoves,
        history: response.history,
        status: response.status,
        decision: response.decision,
        alternatives: response.alternatives,
        lastModelMove: response.modelMove,
        pending: false,
        thinking: false,
        selected: null,
        error: null,
        previewedMoveId: null,
      });
      this.#persist();
      this.#rebuildLocalGame(response.fen, response.legalMoves);
    } catch (error) {
      this.#rollbackMove(preFen, preLegalMoves, error);
    } finally {
      this.#animating = false;
      // Force the scene to reconcile with the authoritative state, even if
      // the FEN happens to be the one it already had (a failed move).
      this.#lastFen = '';
      this.#applyToScene();
    }
  }

  /**
   * Restore the pre-move position when the server did not accept the move.
   *
   * The local rules copy is rebuilt from the authoritative pre-move FEN and
   * the scene is resynchronised in the caller's `finally`, so no optimistically
   * moved or captured piece can be left behind. The pending move record is
   * kept so a retry reuses the same idempotency key.
   */
  #rollbackMove(preFen: string, preLegalMoves: readonly LegalMove[], error: unknown): void {
    this.#rebuildLocalGame(preFen, preLegalMoves);
    this.#lastFen = '';
    this.#store.setState({
      pending: false,
      thinking: false,
      error: describeApiError(error),
    });
  }

  /** Begin the human's move on the board as soon as it is chosen. */
  #animateHumanMove(hint: MoveHint): Promise<void> {
    const scene = this.#scene;
    if (scene === null || !this.#sceneReady) {
      return Promise.resolve();
    }
    return scene.animateMove(hint).then(
      () => undefined,
      () => undefined,
    );
  }

  /** Animate only the model's reply; the human move is already on screen. */
  async #animateModelReply(response: {
    readonly humanMove: PlayedMove;
    readonly modelMove: PlayedMove | null;
  }): Promise<void> {
    const scene = this.#scene;
    if (scene === null || !this.#sceneReady) {
      return;
    }
    if (response.modelMove !== null) {
      const modelHint = this.#hintFor(response.modelMove);
      this.#advanceLocalGame(response.modelMove);
      await scene.animateMove(modelHint);
      scene.setLastMove(response.modelMove.from, response.modelMove.to);
    } else {
      scene.setLastMove(response.humanMove.from, response.humanMove.to);
    }
  }

  /** Play a move in the local copy of the rules, so it stays in step. */
  #advanceLocalMove(from: Square, to: Square, promotion: PromotionPiece | undefined): void {
    this.#localGame.move({
      from,
      to,
      ...(promotion === undefined ? {} : { promotion }),
    });
  }

  /** Advance the local game by an already-described move. */
  #advanceLocalGame(move: PlayedMove): void {
    this.#advanceLocalMove(move.from, move.to, move.promotion);
  }

  /**
   * Describe a local legal move well enough to animate it immediately.
   *
   * The flags come from the local copy of the rules, which says whether the
   * move castles or takes en passant; the server's copy is only a fallback
   * when the local move is somehow missing. The promotion comes from the
   * player's choice, never guessed.
   */
  #hintForLocalMove(
    serverMoves: readonly LegalMove[],
    from: Square,
    to: Square,
    promotion: PromotionPiece | undefined,
  ): MoveHint {
    const id = `${from}${to}${promotion ?? ''}`;
    const localMoves = this.#localGame.legalMoves();
    const local =
      localMoves.find((candidate) => candidate.id === id) ??
      localMoves.find(
        (candidate) =>
          candidate.from === from && candidate.to === to && candidate.promotion === promotion,
      );
    const server = serverMoves.find((candidate) => candidate.id === id);
    return {
      from,
      to,
      ...(promotion === undefined ? {} : { promotion }),
      flags: local?.flags ?? server?.flags ?? [],
    };
  }

  /**
   * Describe a move well enough to animate it.
   *
   * The flags come from the local copy of the rules; they say whether the
   * move was a castle or an en passant capture, both of which move more
   * than one piece.
   */
  #hintFor(move: PlayedMove): MoveHint {
    const local = this.#localGame.legalMoves().find((candidate) => candidate.id === move.id);
    return {
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
      flags: local?.flags ?? [],
    };
  }

  /**
   * The idempotency key for a move, reusing the previous one for a retry.
   */
  #idempotencyKeyFor(
    signature: string,
    from: Square,
    to: Square,
    promotion: PromotionPiece | undefined,
  ): string {
    const existing = this.#pendingMove;
    if (existing?.signature === signature) {
      return existing.key;
    }
    const pending: PendingMove = { signature, key: newIdempotencyKey(), from, to, promotion };
    this.#pendingMove = pending;
    return pending.key;
  }

  /**
   * Retry the request that failed.
   *
   * The same idempotency key is reused, so a request that did reach the
   * model is never asked for twice.
   */
  retry(): void {
    const pendingBranch = this.#pendingBranch;
    if (pendingBranch !== null) {
      void this.branchTo(pendingBranch.moveId);
      return;
    }
    const pending = this.#pendingMove;
    if (pending === null) {
      void this.newGame();
      return;
    }
    void this.#submitMove(pending.from, pending.to, pending.promotion);
  }

  // ── The alternate timeline ───────────────────────────────────────────────

  /**
   * Fork a branch from an alternative the model considered.
   *
   * The alternatives are already on the server, so this costs no provider
   * call at all. The new branch gets a token of its own, and the mainline
   * keeps its own, so both lines stay reachable.
   */
  async branchTo(moveId: string): Promise<void> {
    const state = this.#store.getState();
    if (state.pending || state.gameId === null || state.branchId === null) {
      return;
    }
    const sessionToken = tokenFor(state.branchTokens, state.branchId);
    if (sessionToken === null) {
      this.#store.setState({
        timelineError:
          'This branch cannot be opened: its session token is not held in this tab. Go back to the mainline, or reload with "keep me signed in" turned on.',
      });
      return;
    }

    const signature = `${state.branchId}|${moveId}`;
    const key = this.#idempotencyKeyForBranch(signature, moveId);
    const credential = credentialFor(this.#vault, state.provider);

    this.#store.setState({ pending: true, error: null, timelineError: null });

    try {
      const response = await this.#api.branch({
        gameId: state.gameId,
        branchId: state.branchId,
        sessionToken,
        moveId,
        idempotencyKey: key,
        ...(credential === undefined ? {} : { credential }),
      });

      this.#pendingBranch = null;
      const san = state.alternatives.find((alternative) => alternative.id === moveId)?.san ?? null;
      const facts: readonly BranchFacts[] = [
        ...this.#branchFacts,
        {
          branchId: response.branchId,
          parentBranchId: state.branchId,
          ply: this.#decisionPly,
          san,
        },
      ];
      this.#branchFacts = facts;

      this.#store.setState({
        phase: 'playing',
        branchId: response.branchId,
        sessionToken: response.sessionToken,
        branchTokens: withToken(state.branchTokens, response.branchId, response.sessionToken),
        style: response.style,
        fen: response.fen,
        turn: response.turn,
        legalMoves: response.legalMoves,
        history: response.history,
        status: response.status,
        // The model has not been asked on this branch yet, so there is no
        // decision and no ranking to show for it.
        decision: null,
        alternatives: [],
        lastModelMove: null,
        pending: false,
        thinking: false,
        selected: null,
        error: null,
        previewedMoveId: null,
        branches: buildTimeline(facts, response.branchId),
        activeBranchId: response.branchId,
      });
      this.#persist();
      this.#rebuildLocalGame(response.fen, response.legalMoves);
    } catch (error) {
      this.#store.setState({
        pending: false,
        thinking: false,
        timelineError: describeApiError(error),
      });
    }
  }

  /** The idempotency key for a branch, reusing the previous one for a retry. */
  #idempotencyKeyForBranch(signature: string, moveId: string): string {
    const existing = this.#pendingBranch;
    if (existing?.signature === signature) {
      return existing.key;
    }
    const pending: PendingBranch = { signature, key: newIdempotencyKey(), moveId };
    this.#pendingBranch = pending;
    return pending.key;
  }

  /**
   * Look at another branch.
   *
   * This is a read: it costs no provider call, because the line is already
   * on the server.
   */
  async selectBranch(branchId: string): Promise<void> {
    const state = this.#store.getState();
    if (state.pending || state.gameId === null) {
      return;
    }
    const sessionToken = tokenFor(state.branchTokens, branchId);
    if (sessionToken === null) {
      this.#store.setState({
        timelineError:
          'That branch cannot be opened: its session token is not held in this tab. Go back to the mainline, or reload with "keep me signed in" turned on.',
      });
      return;
    }

    this.#store.setState({ pending: true, error: null, timelineError: null });

    try {
      const remote = await this.#api.gameState({
        gameId: state.gameId,
        branchId,
        sessionToken,
      });
      this.#store.setState({
        branchId: remote.branchId,
        sessionToken: remote.sessionToken,
        branchTokens: withToken(state.branchTokens, remote.branchId, remote.sessionToken),
        style: remote.style,
        fen: remote.fen,
        turn: remote.turn,
        legalMoves: remote.legalMoves,
        history: remote.history,
        status: remote.status,
        decision: null,
        alternatives: [],
        lastModelMove: null,
        selected: null,
        pending: false,
        thinking: false,
        error: null,
        previewedMoveId: null,
        branches: buildTimeline(this.#branchFacts, remote.branchId),
        activeBranchId: remote.branchId,
      });
      this.#persist();
      this.#rebuildLocalGame(remote.fen, remote.legalMoves);
    } catch (error) {
      this.#store.setState({
        pending: false,
        thinking: false,
        timelineError: describeApiError(error),
      });
    }
  }

  /** Go back to the mainline. */
  returnToMainline(): Promise<void> {
    return this.selectBranch(MAINLINE_BRANCH_ID);
  }

  /** The player started or stopped previewing an alternative. */
  previewAlternative(moveId: string | null): void {
    this.#store.setState({ previewedMoveId: moveId });
  }

  // ── Resigning ────────────────────────────────────────────────────────────

  /** Resign the game. */
  async resign(): Promise<void> {
    const state = this.#store.getState();
    if (state.pending || state.gameId === null || state.branchId === null) {
      return;
    }
    if (state.status.over) {
      return;
    }
    const sessionToken = tokenFor(state.branchTokens, state.branchId);
    if (sessionToken === null) {
      this.#store.setState({
        error:
          'This game cannot be resigned: its session token is not held in this tab. Go back to the mainline, or reload with "keep me signed in" turned on.',
      });
      return;
    }

    this.#store.setState({ pending: true, error: null });

    try {
      const response = await this.#api.resign({
        gameId: state.gameId,
        branchId: state.branchId,
        sessionToken,
      });
      this.#store.setState({
        phase: 'over',
        style: response.style,
        status: response.status,
        fen: response.fen,
        turn: response.turn,
        legalMoves: response.legalMoves,
        history: response.history,
        sessionToken: response.sessionToken,
        branchTokens: withToken(state.branchTokens, response.branchId, response.sessionToken),
        pending: false,
        thinking: false,
        error: null,
      });
      this.#persist();
    } catch (error) {
      this.#store.setState({
        pending: false,
        thinking: false,
        error: this.#describeResignationFailure(error),
      });
    }
  }

  /** What to say when the resignation was refused. */
  #describeResignationFailure(error: unknown): string {
    if (isApiError(error) && error.code === 'not-found') {
      return 'This game could not be resigned because the server no longer has it. Start a new game.';
    }
    return `The game could not be resigned: ${withFullStop(describeApiError(error))}`;
  }

  // ── Exporting ────────────────────────────────────────────────────────────

  /** Download the game as PGN. */
  downloadPgn(): void {
    const state = this.#store.getState();
    let pgn: string;
    try {
      pgn = exportPgn(state.history, state.status);
    } catch {
      this.#store.setState({
        error: 'The game could not be exported: its move list could not be replayed.',
      });
      return;
    }
    const name = pgnFileName(state.gameId ?? 'game', state.branchId ?? MAINLINE_BRANCH_ID);
    const url = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.rel = 'noopener';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  #onStateChanged(state: AppState): void {
    this.#highlights = buildHighlightMap(state.legalMoves);
    this.#panels.render(state, this.#attributionFor(state));
    this.#mirror.setSelection(state.selected, this.#highlights);
    this.#mirror.setCursor(state.cursor);
    this.#mirror.setCheck(state.inCheck, state.turn);
    this.#checkBadge.hidden = !state.inCheck;
    this.#announce(state);
    this.#applyToScene();
    this.#timeline.render({
      entries: state.branches,
      alternatives: state.alternatives,
      hasProbabilities: state.decision?.hasProbabilities ?? false,
      busy: state.pending,
      error: state.timelineError,
      decision: this.#decisionView(state),
      previewedMoveId: state.previewedMoveId,
      modelLabel: this.#modelLabel(state),
    });
    this.#landing.render({
      catalogue: buildCatalogue(state.providers, state.demoMode),
      selectedOptionId: this.#selectedOptionId(state),
      humanColor: state.humanColor,
      style: state.style,
      loading: state.providers.length === 0 && state.pending,
      busy: state.phase === 'creating',
      error: state.phase === 'landing' ? state.error : null,
      note: state.phase === 'landing' ? state.landingNote : null,
      hasKey: this.#vault.has,
      keepSignedIn: this.#keepSignedIn,
    });
    this.#syncWinScreen(state);
  }

  /**
   * Show the end-of-game dialog exactly once when a game finishes.
   *
   * Only a transition to `over` on the same game and branch the player was
   * already playing opens the dialog: restoring an already-finished game or
   * navigating the timeline does not spring it open, and a re-render after
   * the player chose "Review board" never reopens it.
   */
  #syncWinScreen(state: AppState): void {
    const inGame = state.phase === 'playing' || state.phase === 'over';
    if (!inGame) {
      if (this.#winScreen.visible) {
        this.#winScreen.hide({ restoreFocus: false });
      }
      this.#winScreenKey = null;
      this.#winScreenShown = false;
      return;
    }
    const key = `${state.gameId ?? ''}:${state.branchId ?? ''}`;
    if (key !== this.#winScreenKey) {
      if (this.#winScreen.visible) {
        this.#winScreen.hide({ restoreFocus: false });
      }
      this.#winScreenKey = key;
      this.#winScreenShown = false;
      return;
    }
    if (state.phase === 'over' && state.status.over && !this.#winScreenShown) {
      this.#winScreenShown = true;
      this.#winScreen.show(
        describeGameOver(state.status, state.humanColor, this.#attributionFor(state)),
      );
    }
  }

  /** Put keyboard focus back on the board after the win screen closes. */
  #focusBoardForReview(): void {
    const grid = document.querySelector<HTMLElement>('.board-a11y__grid');
    if (grid !== null) {
      grid.focus({ preventScroll: true });
    }
  }

  /** If closing a dialog left focus on the body, return it to the board. */
  #focusBoardIfFocusLost(): void {
    if (document.activeElement === null || document.activeElement === document.body) {
      this.#focusBoardForReview();
    }
  }

  /** The identifier of the option the landing screen has selected. */
  #selectedOptionId(state: AppState): string | null {
    const catalogue = buildCatalogue(state.providers, state.demoMode);
    const match = catalogue.options.find(
      (option) => option.provider === state.provider && option.mode === state.playMode,
    );
    return match?.id ?? null;
  }

  /** Who played, for the panels. */
  #attributionFor(state: AppState): Attribution {
    const providerId: ProviderId = state.decision?.provider ?? state.provider;
    return attributionFor(state.providers, providerId);
  }

  /** What the timeline panel needs to know about the last decision. */
  #decisionView(state: AppState): TimelineDecisionView | null {
    return decisionView(state.decision, state.lastModelMove?.san ?? null);
  }

  /**
   * The name of the provider that actually played, as the deployment names it.
   *
   * The label is the server's own, taken from the provider list: `jev` is
   * "Jev (TypeSafe)" and `mock` is "Mock (deterministic)". The interface must
   * never show the mock's move as though Jev had played it, and it must never
   * invent a name either — when the deployment does not describe the provider
   * that answered, this returns `null` and the panel speaks of "the model".
   */
  #modelLabel(state: AppState): string | null {
    const provider = state.decision?.provider;
    if (provider === undefined) {
      return null;
    }
    const descriptor = state.providers.find((candidate) => candidate.id === provider);
    return descriptor?.label ?? null;
  }

  /**
   * Say what is going on.
   *
   * The board is a canvas, so a screen reader cannot see it. Everything
   * that happens on the board is said out loud as well: whose turn it is,
   * what was just played and what is selected.
   */
  #announce(state: AppState): void {
    const attribution = this.#attributionFor(state);
    const parts: string[] = [
      providerStatusLine({
        turn: state.turn,
        humanColor: state.humanColor,
        thinking: state.thinking,
        over: state.status.over,
        result: state.status.result,
        termination: state.status.termination?.kind,
        shortName: attribution.shortName,
      }),
    ];
    if (state.inCheck) {
      parts.push(`${state.turn === 'white' ? 'White' : 'Black'} is in check.`);
    }
    if (state.selected !== null) {
      const count = this.#highlights.get(state.selected)?.length ?? 0;
      parts.push(`Selected ${state.selected}, ${count} legal ${count === 1 ? 'move' : 'moves'}.`);
    } else if (state.history.length > 0) {
      parts.push(formatLastMove(state.history));
    }
    this.#mirror.announce(parts.join(' '));
  }

  #applyToScene(): void {
    const scene = this.#scene;
    if (scene === null || !this.#sceneReady) {
      return;
    }
    const state = this.#store.getState();
    const orientation = state.humanColor === 'white' ? 'white' : 'black';
    scene.setOrientation(orientation);
    scene.setHumanColor(state.humanColor);
    if (!this.#animating && state.fen !== this.#lastFen) {
      this.#lastFen = state.fen;
      scene.setPosition(state.fen);
      this.#mirror.setPosition(parseFenBoard(state.fen));
      this.#showLastMove(state);
    }
    scene.setHighlights(this.#highlights);
    scene.setSelected(state.selected);
    scene.setCursor(state.cursor);
    scene.setInputEnabled(
      !state.pending && !this.#animating && !state.status.over && state.phase === 'playing',
    );
    scene.setArrows(
      arrowSpecsForDecision(this.#decisionView(state), state.alternatives, state.previewedMoveId),
    );
  }

  /** Marks the last move of the line on the board. */
  #showLastMove(state: AppState): void {
    const scene = this.#scene;
    if (scene === null) {
      return;
    }
    const last = state.history[state.history.length - 1];
    if (last === undefined) {
      scene.setLastMove(null, null);
      return;
    }
    scene.setLastMove(last.from, last.to);
  }

  /**
   * Keep the saved record and, when the player asked for it, the tokens.
   *
   * Only non-sensitive metadata goes into the long-lived storage. The
   * tokens go into the tab's session storage and only when the player
   * asked for that; the credential is not here at all.
   */
  #persist(): void {
    if (this.#api.mode === 'static') {
      return;
    }
    const state = this.#store.getState();
    if (state.gameId === null || state.branchId === null) {
      return;
    }
    saveSavedGame(this.#localStorage, {
      gameId: state.gameId,
      branchId: state.branchId,
      provider: state.provider,
      humanColor: state.humanColor,
      style: state.style,
      branches: this.#branchFacts,
    });
    if (this.#keepSignedIn) {
      saveSessionTokens(this.#sessionStorage, state.branchTokens);
    }
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** Add a full stop to a message that does not already end in punctuation. */
function withFullStop(message: string): string {
  return /[.!?]$/.test(message) ? message : `${message}.`;
}

type Settled<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

/** Wrap a promise so its rejection is a value, never an unhandled error. */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  );
}
