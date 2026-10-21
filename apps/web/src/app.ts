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
 *    server can recognise it as the same attempt.
 */

import Phaser from 'phaser';
import { createGame } from '@jevs-gambit/chess-core';
import type { ChessGame } from '@jevs-gambit/chess-core';
import type { Color, LegalMove, PlayedMove, PromotionPiece, Square } from '@jevs-gambit/contracts';

import { newIdempotencyKey } from './api/client.js';
import type { ApiClient } from './api/client.js';
import { describeApiError } from './api/errors.js';
import { BoardScene } from './game/board.js';
import type { MoveHint } from './game/board.js';
import { buildHighlightMap, reconcileLegalMoves } from './game/legality.js';
import type { HighlightMap } from './game/legality.js';
import { formatLastMove, formatStatusLine } from './game/format.js';
import { classifyClick } from './game/interaction.js';
import { parseFenBoard, squaresOfColor } from './game/position.js';
import type { Store } from './state/store.js';
import type { AppState } from './state/store.js';
import type { BoardMirror } from './ui/board-a11y.js';
import type { Panels } from './ui/panels.js';
import { PromotionDialog } from './ui/promotion.js';

/** How the application is configured. */
export interface AppOptions {
  readonly api: ApiClient;
  readonly store: Store;
  readonly panels: Panels;
  readonly mirror: BoardMirror;
  /** The element the promotion dialog lives in. */
  readonly promotionRoot: HTMLElement;
  /** The id of the element the board canvas is mounted in. */
  readonly canvasParent: string;
}

/** A move waiting to be sent, remembered so a retry can reuse its key. */
interface PendingMove {
  readonly signature: string;
  readonly key: string;
  readonly from: Square;
  readonly to: Square;
  readonly promotion: PromotionPiece | undefined;
}

/** How many times the client asks the server whether it is our turn yet. */
const SYNC_ATTEMPTS = 6;

export class JevsGambitApp {
  readonly #api: ApiClient;
  readonly #store: Store;
  readonly #panels: Panels;
  readonly #mirror: BoardMirror;
  readonly #promotion: PromotionDialog;
  readonly #canvasParent: string;

  #game: Phaser.Game | null = null;
  #scene: BoardScene | null = null;
  #sceneReady = false;
  #animating = false;
  #lastFen = '';
  #localGame: ChessGame = createGame();
  #highlights: HighlightMap = new Map();
  #pendingMove: PendingMove | null = null;
  #promotionCandidates: readonly LegalMove[] = [];

  constructor(options: AppOptions) {
    this.#api = options.api;
    this.#store = options.store;
    this.#panels = options.panels;
    this.#mirror = options.mirror;
    this.#canvasParent = options.canvasParent;

    this.#promotion = new PromotionDialog(options.promotionRoot, {
      onChoose: (piece) => {
        this.#choosePromotion(piece);
      },
      onCancel: () => {
        this.#promotionCandidates = [];
      },
    });

    this.#store.subscribe((state) => {
      this.#onStateChanged(state);
    });
  }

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

  /** Start a new game against the server. */
  async newGame(): Promise<void> {
    const state = this.#store.getState();
    this.#store.setState({ phase: 'creating', error: null, selected: null, thinking: false });
    try {
      const created = await this.#api.createGame({
        provider: state.provider,
        humanColor: state.humanColor,
      });

      this.#store.setState({
        phase: 'playing',
        gameId: created.gameId,
        branchId: created.branchId,
        sessionToken: created.sessionToken,
        humanColor: created.humanColor,
        fen: created.fen,
        turn: created.turn,
        legalMoves: created.legalMoves,
        status: created.status,
        history: [],
        decision: null,
        alternatives: [],
        selected: null,
        error: null,
        pending: false,
        thinking: false,
      });

      await this.#syncFromServer(created.gameId, created.branchId, created.sessionToken);
    } catch (error) {
      this.#store.setState({
        phase: 'landing',
        pending: false,
        thinking: false,
        error: describeApiError(error),
      });
    }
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
    readonly fen: string;
    readonly turn: Color;
    readonly legalMoves: readonly LegalMove[];
    readonly history: readonly PlayedMove[];
    readonly status: AppState['status'];
    readonly sessionToken: string;
  }): void {
    this.#store.setState({
      fen: remote.fen,
      turn: remote.turn,
      legalMoves: remote.legalMoves,
      history: remote.history,
      status: remote.status,
      sessionToken: remote.sessionToken,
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
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /** A square was activated, by pointer or by keyboard. */
  handleSquareActivated(square: Square): void {
    const state = this.#store.getState();
    if (state.pending || state.status.over || state.phase !== 'playing') {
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
    if (state.pending || state.status.over || state.phase !== 'playing') {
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
    if (state.pending || state.status.over) {
      return;
    }
    const { gameId, branchId, sessionToken } = state;
    if (gameId === null || branchId === null || sessionToken === null) {
      return;
    }

    const signature = `${from}${to}${promotion ?? ''}`;
    const key = this.#idempotencyKeyFor(signature, from, to, promotion);

    this.#animating = true;
    this.#store.setState({
      pending: true,
      thinking: true,
      selected: null,
      error: null,
    });

    try {
      const response = await this.#api.submitMove({
        gameId,
        branchId,
        sessionToken,
        move: promotion === undefined ? { from, to } : { from, to, promotion },
        idempotencyKey: key,
      });

      this.#pendingMove = null;
      this.#store.setState({
        phase: response.status.over ? 'over' : 'playing',
        gameId: response.gameId,
        branchId: response.branchId,
        sessionToken: response.sessionToken,
        fen: response.fen,
        turn: response.turn,
        legalMoves: response.legalMoves,
        history: response.history,
        status: response.status,
        decision: response.decision,
        alternatives: response.alternatives,
        pending: false,
        thinking: false,
        selected: null,
        error: null,
      });

      await this.#animateMoves(response);
      this.#rebuildLocalGame(response.fen, response.legalMoves);
    } catch (error) {
      this.#store.setState({
        pending: false,
        thinking: false,
        error: describeApiError(error),
      });
    } finally {
      this.#animating = false;
      this.#applyToScene();
    }
  }

  /** The idempotency key for a move, reusing the previous one for a retry. */
  #idempotencyKeyFor(
    signature: string,
    from: Square,
    to: Square,
    promotion: PromotionPiece | undefined,
  ): string {
    const existing = this.#pendingMove;
    if (existing !== null && existing.signature === signature) {
      return existing.key;
    }
    const pending: PendingMove = { signature, key: newIdempotencyKey(), from, to, promotion };
    this.#pendingMove = pending;
    return pending.key;
  }

  /** Retry the move that failed. The same idempotency key is reused. */
  retry(): void {
    const pending = this.#pendingMove;
    if (pending === null) {
      void this.newGame();
      return;
    }
    void this.#submitMove(pending.from, pending.to, pending.promotion);
  }

  /** Animate the human's move and then the model's reply. */
  async #animateMoves(response: {
    readonly humanMove: PlayedMove;
    readonly modelMove: PlayedMove | null;
  }): Promise<void> {
    const scene = this.#scene;
    if (scene === null || !this.#sceneReady) {
      return;
    }
    const humanHint = this.#hintFor(response.humanMove);
    this.#advanceLocalGame(response.humanMove);
    await scene.animateMove(humanHint);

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
  #advanceLocalGame(move: PlayedMove): void {
    this.#localGame.move({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    });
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

  // ── Rendering ────────────────────────────────────────────────────────────

  #onStateChanged(state: AppState): void {
    this.#highlights = buildHighlightMap(state.legalMoves);
    this.#panels.render(state);
    this.#mirror.setSelection(state.selected, this.#highlights);
    this.#mirror.setCursor(state.cursor);
    this.#announce(state);
    this.#applyToScene();
  }

  /**
   * Say what is going on.
   *
   * The board is a canvas, so a screen reader cannot see it. Everything
   * that happens on the board is said out loud as well: whose turn it is,
   * what was just played and what is selected.
   */
  #announce(state: AppState): void {
    const status = formatStatusLine({
      turn: state.turn,
      humanColor: state.humanColor,
      thinking: state.thinking,
      over: state.status.over,
      result: state.status.result,
      termination: state.status.termination?.kind,
    });
    const parts = [status];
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
    }
    scene.setHighlights(this.#highlights);
    scene.setSelected(state.selected);
    scene.setCursor(state.cursor);
    scene.setInputEnabled(!state.pending && !state.status.over && state.phase === 'playing');
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
