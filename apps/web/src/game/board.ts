/**
 * The board scene.
 *
 * The scene owns everything that is drawn on the canvas: the sixty-four
 * squares, the coordinate labels, the pieces, the arrows and the overlays
 * that show what the player may do next.
 *
 * The scene never decides anything about the game. It reports gestures as
 * events - a tap on a square, or a piece dropped on a square - and the
 * application decides what they mean. The server's position is what gets
 * drawn: the scene is told a FEN and shows it.
 *
 * The board is drawn in a fixed space of 640 by 640 pixels and the browser
 * scales that space to fit the container, so a resize never has to redraw
 * anything and never has to rebuild the canvas.
 */

import Phaser from 'phaser';
import type { Color, Square } from '@jevs-gambit/contracts';

import { ArrowState, drawArrows } from './arrows.js';
import type { ArrowSpec } from './arrows.js';
import { CAPTURE_DURATION, MOVE_DURATION, moveTo, toppleAndDestroy } from './animations.js';
import type { Movement } from './animations.js';
import { performMove } from './animator.js';
import type { AnimationBoard, MoveHint } from './animator.js';
import {
  cellCentre,
  cellOrigin,
  fileOf,
  rankOf,
  screenToSquare,
  squareToScreen,
  type Orientation,
} from './coordinates.js';
import type { HighlightMap } from './legality.js';
import { BoardInput } from './input.js';
import { detectMotionPreference, motionDuration } from './motion.js';
import type { MotionSource } from './motion.js';
import { createPieceText, detectUnicodeGlyphSupport, setPieceGlyph } from './pieces.js';
import { parseFenBoard, type BoardPiece } from './position.js';

export type { MoveHint };

/** The key the board scene is registered under. */
export const BOARD_SCENE_KEY = 'board';

/** The size of the board in game-space pixels. The board is always square. */
export const BOARD_PIXELS = 640;

/** The size of one square in game-space pixels. */
export const SQUARE_PIXELS = BOARD_PIXELS / 8;

/** The colour of a light square. */
const LIGHT_SQUARE = 0xeae3d2;
/** The colour of a dark square. */
const DARK_SQUARE = 0x76956b;
/** The overlay drawn on the selected square. */
const SELECTED_COLOUR = 0xf2d24b;
/** The overlay drawn on the squares of the last move. */
const LAST_MOVE_COLOUR = 0xc7ab4f;
/** The colour of the destination markers. */
const MARKER_COLOUR = 0x2a3a28;
/** The colour of the keyboard cursor. */
const CURSOR_COLOUR = 0xb8402c;

/**
 * The order things are drawn in.
 *
 * The arrows sit above the pieces, so that they can be seen, and below the
 * rings that mark the selection, so that the square the player is looking
 * at is never hidden.
 */
const DEPTH_SQUARES = 0;
const DEPTH_OVERLAY = 5;
const DEPTH_LABELS = 6;
const DEPTH_PIECES = 10;
const DEPTH_CAPTURE_EFFECTS = 12;
const DEPTH_ARROWS = 20;
const DEPTH_RINGS = 30;
const DEPTH_DRAGGED = 40;

/** What the board reports back to the application. */
export interface BoardHandlers {
  /** The board has drawn itself and is ready to be told what to show. */
  readonly onReady: () => void;
  /** A square was activated by pointer or by keyboard. */
  readonly onTap: (square: Square) => void;
  /** A piece was dropped on a square. */
  readonly onDrop: (from: Square, to: Square) => void;
}

/** A piece on the board, and the object that draws it. */
interface PieceView {
  readonly text: Phaser.GameObjects.Text;
  piece: BoardPiece;
}

export class BoardScene extends Phaser.Scene {
  /** The Phaser scene, for the input handler. */
  readonly phaser: Phaser.Scene = this;

  readonly #handlers: BoardHandlers;
  #orientation: Orientation = 'white';
  #humanColor: Color = 'white';
  #pieces = new Map<Square, PieceView>();
  #pool: PieceView[] = [];
  #labels: Phaser.GameObjects.Text[] = [];
  #squareGraphics!: Phaser.GameObjects.Graphics;
  #overlayGraphics!: Phaser.GameObjects.Graphics;
  #ringGraphics: Phaser.GameObjects.Graphics | null = null;
  #arrowGraphics: Phaser.GameObjects.Graphics | null = null;
  #highlights: HighlightMap = new Map();
  #selected: Square | null = null;
  #cursor: Square | null = null;
  #lastMove: { readonly from: Square; readonly to: Square } | null = null;
  #input!: BoardInput;
  #unicode = true;
  #inputEnabled = true;
  #draggedView: PieceView | undefined = undefined;
  #dragTarget: Square | null = null;
  #arrows = new ArrowState();
  #positionFen = '';
  #motion: MotionSource = detectMotionPreference();
  #stopMotion: (() => void) | null = null;
  #reducedMotion = false;
  #movements = new Set<Movement>();

  /**
   * The board the animator plays moves on.
   *
   * The animator says what should happen to the pieces; this says what
   * should happen to the objects that draw them, and how long it should
   * take.
   */
  readonly #board: AnimationBoard = {
    pieceAt: (square) => this.#pieces.get(square)?.piece,
    removeAt: async (square) => {
      const view = this.#pieces.get(square);
      if (view === undefined) {
        return;
      }
      this.#pieces.delete(square);
      await this.#toppleOut(view.text, square);
    },
    movePiece: async (from, to) => {
      const view = this.#pieces.get(from);
      if (view === undefined) {
        return;
      }
      const occupant = this.#pieces.get(to);
      if (occupant !== undefined && occupant !== view) {
        // Something was standing on the destination square. It has been
        // taken, so it must not be left behind drawing itself.
        this.#pieces.delete(to);
        occupant.text.destroy();
      }
      this.#pieces.delete(from);
      this.#pieces.set(to, view);
      view.text.setDepth(DEPTH_PIECES);
      const target = cellCentre(squareToScreen(to, this.#orientation), SQUARE_PIXELS);
      await this.#moveTo(view.text, target.x, target.y);
    },
    changePiece: (square, type) => {
      const view = this.#pieces.get(square);
      if (view === undefined) {
        return Promise.resolve();
      }
      view.piece = { color: view.piece.color, type };
      this.#applyGlyph(view);
      return Promise.resolve();
    },
  };

  constructor(handlers: BoardHandlers) {
    super({ key: BOARD_SCENE_KEY });
    this.#handlers = handlers;
  }

  create(): void {
    this.#unicode = detectUnicodeGlyphSupport();
    this.#squareGraphics = this.add.graphics();
    this.#squareGraphics.setDepth(DEPTH_SQUARES);
    this.#overlayGraphics = this.add.graphics();
    this.#overlayGraphics.setDepth(DEPTH_OVERLAY);
    this.#ringGraphics = this.add.graphics();
    this.#ringGraphics.setDepth(DEPTH_RINGS);
    this.#arrowGraphics = this.add.graphics();
    this.#arrowGraphics.setDepth(DEPTH_ARROWS);
    this.#input = new BoardInput(this);
    this.#drawSquares();
    this.#drawLabels();
    this.#watchMotion();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.#release, this);
    this.#handlers.onReady();
  }

  /** Which colour is at the bottom of the board. */
  setOrientation(orientation: Orientation): void {
    if (orientation === this.#orientation) {
      return;
    }
    this.#orientation = orientation;
    this.#drawSquares();
    this.#drawLabels();
    this.#repositionPieces();
    this.#redrawOverlay();
    this.#redrawArrows();
  }

  /** The colour the player is playing. */
  setHumanColor(color: Color): void {
    this.#humanColor = color;
  }

  /**
   * Draw the position described by a FEN.
   *
   * The board is re-drawn in place: the pieces that have not moved keep the
   * object that draws them, and the pieces that have gone are kept for
   * later rather than thrown away, so a long game does not fill the
   * browser with objects it no longer needs.
   */
  setPosition(fen: string): void {
    const board = parseFenBoard(fen);

    if (fen !== this.#positionFen) {
      this.#positionFen = fen;
      // The arrows belonged to the position that has just been left.
      this.#arrows.positionChanged();
    }

    for (const [square, view] of [...this.#pieces]) {
      const piece = board.get(square);
      if (piece === undefined) {
        this.#pieces.delete(square);
        this.#recycleView(view);
        continue;
      }
      if (piece.color !== view.piece.color || piece.type !== view.piece.type) {
        view.piece = piece;
        this.#applyGlyph(view);
      }
      this.#placePiece(square, view);
    }

    for (const [square, piece] of board) {
      if (this.#pieces.has(square)) {
        continue;
      }
      const view = this.#takeView(piece);
      this.#pieces.set(square, view);
      this.#placePiece(square, view);
    }

    this.#redrawArrows();
  }

  /** The legal moves the interface may offer, grouped by origin square. */
  setHighlights(highlights: HighlightMap): void {
    this.#highlights = highlights;
    this.#redrawOverlay();
  }

  /** The square the player has selected. */
  setSelected(square: Square | null): void {
    this.#selected = square;
    this.#redrawOverlay();
  }

  /** The square the keyboard cursor is on. */
  setCursor(square: Square | null): void {
    this.#cursor = square;
    this.#redrawOverlay();
  }

  /** The two squares of the most recent move. */
  setLastMove(from: Square | null, to: Square | null): void {
    this.#lastMove = from === null || to === null ? null : { from, to };
    this.#redrawOverlay();
  }

  /**
   * Show a set of arrows on the board.
   *
   * The list replaces whatever was shown before, so arrows never
   * accumulate and never describe a position that has been left.
   */
  setArrows(arrows: readonly ArrowSpec[]): void {
    this.#arrows.set(arrows);
    this.#redrawArrows();
  }

  /** Take every arrow off the board. */
  clearArrows(): void {
    this.#arrows.clear();
    this.#redrawArrows();
  }

  /** Turn board gestures on or off. */
  setInputEnabled(enabled: boolean): void {
    this.#inputEnabled = enabled;
    this.#input.setEnabled(enabled);
    if (!enabled) {
      void this.#restoreDraggedPiece();
    }
  }

  /**
   * Whether the board should move as little as possible.
   *
   * With less motion asked for, the board still shows the position the move
   * produced and still reports the move; the pieces simply arrive at once.
   */
  setReducedMotion(reduced: boolean): void {
    if (reduced === this.#reducedMotion) {
      return;
    }
    this.#reducedMotion = reduced;
    if (reduced) {
      // Finish whatever is on its way, rather than letting it crawl.
      for (const movement of [...this.#movements]) {
        movement.finish();
      }
    }
  }

  /** Whether the board is moving as little as possible. */
  get reducedMotion(): boolean {
    return this.#reducedMotion;
  }

  /** The square under a board-space point, or `null` when there is none. */
  squareAt(x: number, y: number): Square | null {
    const col = Math.floor(x / SQUARE_PIXELS);
    const row = Math.floor(y / SQUARE_PIXELS);
    if (col < 0 || col > 7 || row < 0 || row > 7) {
      return null;
    }
    return screenToSquare({ col, row }, this.#orientation);
  }

  // ── Input host ───────────────────────────────────────────────────────────

  /** Whether the square holds a piece the player may pick up. */
  canPickUp(square: Square): boolean {
    if (!this.#inputEnabled) {
      return false;
    }
    const view = this.#pieces.get(square);
    if (view?.piece.color !== this.#humanColor) {
      return false;
    }
    const moves = this.#highlights.get(square);
    return moves !== undefined && moves.length > 0;
  }

  /** The player pressed one of their own pieces. */
  onPickUp(square: Square): void {
    const view = this.#pieces.get(square);
    if (view !== undefined) {
      view.text.setDepth(DEPTH_DRAGGED);
      this.#draggedView = view;
    }
    this.#handlers.onTap(square);
  }

  /** The pointer moved while a piece was being dragged. */
  onDragMove(square: Square | null, pointerX: number, pointerY: number): void {
    const view = this.#draggedView;
    if (view === undefined) {
      return;
    }
    view.text.setPosition(pointerX, pointerY);
    view.text.setDepth(DEPTH_DRAGGED);
    this.#dragTarget = square;
    this.#redrawOverlay();
  }

  /** The player released a dragged piece. */
  onDrop(from: Square, to: Square | null): void {
    void this.#handleDrop(from, to);
  }

  /** The player tapped a square that is not one of their own pieces. */
  onTap(square: Square): void {
    this.#handlers.onTap(square);
  }

  // ── Animation ────────────────────────────────────────────────────────────

  /**
   * Animate one move, then settle the board on the resulting position.
   *
   * A capture removes the captured piece, a castle moves the rook with the
   * king, an en passant capture removes the pawn from the square it was
   * standing on, and a promotion replaces the pawn on the last rank. The
   * arrows are hidden while the move is being played, because they would
   * be describing a position that is on its way out.
   */
  async animateMove(hint: MoveHint): Promise<void> {
    this.#arrows.setAnimating(true);
    this.#redrawArrows();
    try {
      await performMove(this.#board, hint);
    } finally {
      this.#arrows.setAnimating(false);
      this.#redrawArrows();
    }
  }

  async #handleDrop(from: Square, to: Square | null): Promise<void> {
    if (to === null) {
      await this.#restoreDraggedPiece();
      return;
    }
    const candidates = this.#highlights.get(from)?.filter((move) => move.to === to) ?? [];
    if (candidates.length > 0) {
      const view = this.#pieces.get(from);
      if (view !== undefined) {
        view.text.setDepth(DEPTH_PIECES);
      }
      this.#draggedView = undefined;
      this.#dragTarget = null;
      this.#handlers.onDrop(from, to);
      return;
    }
    await this.#restoreDraggedPiece();
  }

  async #restoreDraggedPiece(): Promise<void> {
    const view = this.#draggedView;
    this.#draggedView = undefined;
    this.#dragTarget = null;
    if (view === undefined) {
      return;
    }
    const square = this.#squareOf(view);
    if (square === null) {
      return;
    }
    const home = cellCentre(squareToScreen(square, this.#orientation), SQUARE_PIXELS);
    view.text.setDepth(DEPTH_PIECES);
    await this.#moveTo(view.text, home.x, home.y);
  }

  #squareOf(view: PieceView): Square | null {
    for (const [square, candidate] of this.#pieces) {
      if (candidate === view) {
        return square;
      }
    }
    return null;
  }

  // ── Movement ─────────────────────────────────────────────────────────────

  /** Move a piece, taking as long as the player has asked for. */
  async #moveTo(text: Phaser.GameObjects.Text, x: number, y: number): Promise<void> {
    const movement = moveTo(this, text, x, y, motionDuration(MOVE_DURATION, this.#reducedMotion));
    this.#movements.add(movement);
    await movement.done;
    this.#movements.delete(movement);
  }

  /**
   * Knock a captured piece off the board.
   *
   * The piece falls outward from the board's centre, with a small dust puff
   * at the square it left. With reduced motion there is no tween and no
   * dust: the object is destroyed at once.
   */
  async #toppleOut(text: Phaser.GameObjects.Text, square: Square): Promise<void> {
    const file = fileOf(square);
    const direction: 1 | -1 = file <= 3 ? -1 : 1;
    if (!this.#reducedMotion) {
      const centre = cellCentre(squareToScreen(square, this.#orientation), SQUARE_PIXELS);
      this.#spawnDust(centre.x, centre.y);
    }
    const movement = toppleAndDestroy(
      this,
      text,
      motionDuration(CAPTURE_DURATION, this.#reducedMotion),
      direction,
    );
    this.#movements.add(movement);
    await movement.done;
    this.#movements.delete(movement);
  }

  /** A small puff of dust and a couple of sparks where a piece was taken. */
  #spawnDust(x: number, y: number): void {
    const puffs = [
      { dx: -26, dy: 10, radius: 5, alpha: 0.42, duration: 210 },
      { dx: 22, dy: 14, radius: 6, alpha: 0.38, duration: 250 },
      { dx: -6, dy: 22, radius: 4, alpha: 0.32, duration: 190 },
      { dx: 8, dy: 4, radius: 4, alpha: 0.28, duration: 230 },
    ];
    for (const puff of puffs) {
      const speck = this.add.circle(
        x + puff.dx * 0.35,
        y + puff.dy * 0.35,
        puff.radius,
        0xe7dcc4,
        puff.alpha,
      );
      speck.setDepth(DEPTH_CAPTURE_EFFECTS);
      this.tweens.add({
        targets: speck,
        x: x + puff.dx,
        y: y + puff.dy + 8,
        scale: 1.8,
        alpha: 0,
        duration: puff.duration,
        ease: 'Quad.easeOut',
        onComplete: () => {
          speck.destroy();
        },
        onStop: () => {
          speck.destroy();
        },
      });
    }
    const sparks = [
      { dx: -20, dy: -12 },
      { dx: 18, dy: -16 },
    ];
    for (const spark of sparks) {
      const glint = this.add.circle(x, y, 2.4, 0xffd76a, 0.9);
      glint.setDepth(DEPTH_CAPTURE_EFFECTS);
      this.tweens.add({
        targets: glint,
        x: x + spark.dx,
        y: y + spark.dy,
        scale: 0.4,
        alpha: 0,
        duration: 170,
        ease: 'Quad.easeOut',
        onComplete: () => {
          glint.destroy();
        },
        onStop: () => {
          glint.destroy();
        },
      });
    }
  }

  // ── Motion preference ────────────────────────────────────────────────────

  /** Watch the player's motion preference, and let go of it when done. */
  #watchMotion(): void {
    this.#stopMotion = this.#motion.subscribe((preference) => {
      this.setReducedMotion(preference === 'reduced');
    });
    this.setReducedMotion(this.#motion.current === 'reduced');
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  #drawSquares(): void {
    const graphics = this.#squareGraphics;
    graphics.clear();
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const light = (col + row) % 2 === 0;
        const origin = { x: col * SQUARE_PIXELS, y: row * SQUARE_PIXELS };
        graphics.fillStyle(light ? LIGHT_SQUARE : DARK_SQUARE, 1);
        graphics.fillRect(origin.x, origin.y, SQUARE_PIXELS, SQUARE_PIXELS);
      }
    }
  }

  #drawLabels(): void {
    for (const label of this.#labels) {
      label.destroy();
    }
    this.#labels = [];

    const files = 'abcdefgh';
    for (let col = 0; col < 8; col += 1) {
      const square = screenToSquare({ col, row: 7 }, this.#orientation);
      const file = files.charAt(fileOf(square));
      this.#labels.push(this.#makeLabel(file, col, 7, 0.78, 0.82));
    }

    for (let row = 0; row < 8; row += 1) {
      const square = screenToSquare({ col: 0, row }, this.#orientation);
      const rank = String(rankOf(square));
      this.#labels.push(this.#makeLabel(rank, 0, row, 0.06, 0.06));
    }
  }

  #makeLabel(
    content: string,
    col: number,
    row: number,
    offsetX: number,
    offsetY: number,
  ): Phaser.GameObjects.Text {
    const light = (col + row) % 2 === 0;
    const text = this.add.text(
      col * SQUARE_PIXELS + SQUARE_PIXELS * offsetX,
      row * SQUARE_PIXELS + SQUARE_PIXELS * offsetY,
      content,
      {
        fontFamily: '"DejaVu Sans", "Segoe UI", system-ui, sans-serif',
        fontSize: '13px',
        color: light ? '#3d4a36' : '#e6ecd9',
      },
    );
    text.setOrigin(0, 0);
    text.setAlpha(0.75);
    text.setDepth(DEPTH_LABELS);
    return text;
  }

  /**
   * Draw the washes and the rings.
   *
   * The washes are under the pieces, because they are the colour of the
   * square rather than a mark on it. The rings are over the pieces, and
   * over the arrows, because they are marks that must be seen.
   */
  #redrawOverlay(): void {
    const overlay = this.#overlayGraphics;
    overlay.clear();

    if (this.#lastMove !== null) {
      overlay.fillStyle(LAST_MOVE_COLOUR, 0.35);
      this.#fillCell(overlay, this.#lastMove.from);
      this.#fillCell(overlay, this.#lastMove.to);
    }

    if (this.#selected !== null) {
      overlay.fillStyle(SELECTED_COLOUR, 0.45);
      this.#fillCell(overlay, this.#selected);
    }

    const rings = this.#ringGraphics;
    if (rings === null) {
      return;
    }
    rings.clear();

    const selectedMoves =
      this.#selected === null ? undefined : this.#highlights.get(this.#selected);
    if (selectedMoves !== undefined) {
      for (const move of selectedMoves) {
        const quiet = move.capture === undefined;
        rings.fillStyle(MARKER_COLOUR, quiet ? 0.28 : 0.5);
        const centre = cellCentre(squareToScreen(move.to, this.#orientation), SQUARE_PIXELS);
        if (quiet) {
          rings.fillCircle(centre.x, centre.y, SQUARE_PIXELS * 0.16);
        } else {
          rings.lineStyle(SQUARE_PIXELS * 0.09, MARKER_COLOUR, 0.55);
          rings.strokeCircle(centre.x, centre.y, SQUARE_PIXELS * 0.42);
        }
      }
    }

    if (this.#dragTarget !== null && this.#draggedView !== undefined) {
      rings.lineStyle(SQUARE_PIXELS * 0.07, MARKER_COLOUR, 0.7);
      const centre = cellCentre(squareToScreen(this.#dragTarget, this.#orientation), SQUARE_PIXELS);
      rings.strokeCircle(centre.x, centre.y, SQUARE_PIXELS * 0.44);
    }

    if (this.#cursor !== null) {
      rings.lineStyle(3, CURSOR_COLOUR, 0.95);
      const origin = cellOrigin(squareToScreen(this.#cursor, this.#orientation), SQUARE_PIXELS);
      rings.strokeRect(origin.x + 2, origin.y + 2, SQUARE_PIXELS - 4, SQUARE_PIXELS - 4);
    }
  }

  /** Draw the arrows that belong on the board right now. */
  #redrawArrows(): void {
    const graphics = this.#arrowGraphics;
    if (graphics === null) {
      return;
    }
    drawArrows(graphics, this.#arrows.visible(), this.#orientation, SQUARE_PIXELS);
  }

  #fillCell(graphics: Phaser.GameObjects.Graphics, square: Square): void {
    const origin = cellOrigin(squareToScreen(square, this.#orientation), SQUARE_PIXELS);
    graphics.fillRect(origin.x, origin.y, SQUARE_PIXELS, SQUARE_PIXELS);
  }

  #placePiece(square: Square, view: PieceView): void {
    const centre = cellCentre(squareToScreen(square, this.#orientation), SQUARE_PIXELS);
    view.text.setPosition(centre.x, centre.y);
  }

  #repositionPieces(): void {
    for (const [square, view] of this.#pieces) {
      this.#placePiece(square, view);
    }
  }

  #applyGlyph(view: PieceView): void {
    setPieceGlyph(view.text, view.piece.color, view.piece.type, this.#unicode);
  }

  // ── Pieces ───────────────────────────────────────────────────────────────

  /** Take a piece off the board and keep it for the next one that needs it. */
  #recycleView(view: PieceView): void {
    view.text.setVisible(false);
    view.text.setAlpha(1);
    view.text.setScale(1);
    view.text.setRotation(0);
    view.text.setDepth(DEPTH_PIECES);
    this.#pool.push(view);
  }

  /** Get a piece to draw, reusing one that is not being used any more. */
  #takeView(piece: BoardPiece): PieceView {
    const pooled = this.#pool.pop();
    if (pooled === undefined) {
      const text = createPieceText(
        this,
        piece.color,
        piece.type,
        SQUARE_PIXELS * 0.74,
        this.#unicode,
      );
      text.setDepth(DEPTH_PIECES);
      return { text, piece };
    }
    pooled.piece = piece;
    pooled.text.setVisible(true);
    pooled.text.setAlpha(1);
    pooled.text.setScale(1);
    pooled.text.setRotation(0);
    pooled.text.setDepth(DEPTH_PIECES);
    this.#applyGlyph(pooled);
    return pooled;
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  /**
   * Let go of everything the scene is holding.
   *
   * The scene is shut down when the game is torn down. Every listener, every
   * tween and every object the scene created is released here, so that
   * playing a game, starting another and starting a third does not leave a
   * trail behind.
   */
  #release(): void {
    this.#stopMotion?.();
    this.#stopMotion = null;
    for (const movement of [...this.#movements]) {
      movement.cancel();
    }
    this.#movements.clear();
    this.#input.destroy();
    this.#squareGraphics?.destroy();
    this.#overlayGraphics?.destroy();
    this.#ringGraphics?.destroy();
    this.#arrowGraphics?.destroy();
    this.#ringGraphics = null;
    this.#arrowGraphics = null;
    for (const view of this.#pieces.values()) {
      view.text.destroy();
    }
    this.#pieces.clear();
    for (const view of this.#pool) {
      view.text.destroy();
    }
    this.#pool = [];
    for (const label of this.#labels) {
      label.destroy();
    }
    this.#labels = [];
  }
}
