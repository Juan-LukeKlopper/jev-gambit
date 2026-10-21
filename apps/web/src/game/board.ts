/**
 * The board scene.
 *
 * The scene owns everything that is drawn on the canvas: the sixty-four
 * squares, the coordinate labels, the pieces and the overlays that show what
 * the player may do next.
 *
 * The scene never decides anything about the game. It reports gestures as
 * events — a tap on a square, or a piece dropped on a square — and the
 * application decides what they mean. The server's position is what gets
 * drawn: the scene is told a FEN and shows it.
 */

import Phaser from 'phaser';
import type { Color, PromotionPiece, Square } from '@jevs-gambit/contracts';

import { fadeOutAndDestroy, moveTo } from './animations.js';
import {
  cellCentre,
  cellOrigin,
  fileOf,
  rankOf,
  screenToSquare,
  squareAt,
  squareToScreen,
  type Orientation,
} from './coordinates.js';
import type { HighlightMap } from './legality.js';
import { BoardInput } from './input.js';
import { createPieceText, detectUnicodeGlyphSupport, setPieceGlyph } from './pieces.js';
import { parseFenBoard, type BoardPiece } from './position.js';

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

const DEPTH_SQUARES = 0;
const DEPTH_OVERLAY = 5;
const DEPTH_LABELS = 6;
const DEPTH_PIECES = 10;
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

/** A move the scene should animate. */
export interface MoveHint {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
  /** The contract's flag vocabulary: `K`, `Q`, `e`, `p`. */
  readonly flags: readonly string[];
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
  #labels: Phaser.GameObjects.Text[] = [];
  #squareGraphics!: Phaser.GameObjects.Graphics;
  #overlayGraphics!: Phaser.GameObjects.Graphics;
  #highlights: HighlightMap = new Map();
  #selected: Square | null = null;
  #cursor: Square | null = null;
  #lastMove: { readonly from: Square; readonly to: Square } | null = null;
  #input!: BoardInput;
  #unicode = true;
  #inputEnabled = true;
  #draggedView: PieceView | undefined = undefined;
  #dragTarget: Square | null = null;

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
    this.#input = new BoardInput(this);
    this.#drawSquares();
    this.#drawLabels();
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
  }

  /** The colour the player is playing. */
  setHumanColor(color: Color): void {
    this.#humanColor = color;
  }

  /** Draw the position described by a FEN. */
  setPosition(fen: string): void {
    const board = parseFenBoard(fen);

    for (const [square, view] of [...this.#pieces]) {
      const piece = board.get(square);
      if (piece === undefined) {
        view.text.destroy();
        this.#pieces.delete(square);
        continue;
      }
      view.piece = piece;
      this.#applyGlyph(view);
      this.#placePiece(square, view);
    }

    for (const [square, piece] of board) {
      if (this.#pieces.has(square)) {
        continue;
      }
      const text = createPieceText(
        this,
        piece.color,
        piece.type,
        SQUARE_PIXELS * 0.74,
        this.#unicode,
      );
      text.setDepth(DEPTH_PIECES);
      const view: PieceView = { text, piece };
      this.#pieces.set(square, view);
      this.#placePiece(square, view);
    }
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

  /** Turn board gestures on or off. */
  setInputEnabled(enabled: boolean): void {
    this.#inputEnabled = enabled;
    this.#input.setEnabled(enabled);
    if (!enabled) {
      void this.#restoreDraggedPiece();
    }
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

  /** Animate one move, then settle the board on the resulting position. */
  async animateMove(hint: MoveHint): Promise<void> {
    const mover = this.#pieces.get(hint.from);
    const target = cellCentre(squareToScreen(hint.to, this.#orientation), SQUARE_PIXELS);

    const occupant = this.#pieces.get(hint.to);
    if (occupant !== undefined && occupant !== mover) {
      this.#pieces.delete(hint.to);
      await fadeOutAndDestroy(this, occupant.text);
    }

    if (hint.flags.includes('e')) {
      const capturedSquare = squareAt(fileOf(hint.to), rankOf(hint.from));
      const captured = this.#pieces.get(capturedSquare);
      if (captured !== undefined) {
        this.#pieces.delete(capturedSquare);
        await fadeOutAndDestroy(this, captured.text);
      }
    }

    if (mover !== undefined) {
      this.#pieces.delete(hint.from);
      this.#pieces.set(hint.to, mover);
      mover.text.setDepth(DEPTH_PIECES);
      await moveTo(this, mover.text, target.x, target.y);
      if (hint.promotion !== undefined) {
        mover.piece = { color: mover.piece.color, type: hint.promotion };
        this.#applyGlyph(mover);
      }
    }

    const rank = rankOf(hint.from);
    if (hint.flags.includes('K')) {
      await this.#slide(squareAt(7, rank), squareAt(5, rank));
    }
    if (hint.flags.includes('Q')) {
      await this.#slide(squareAt(0, rank), squareAt(3, rank));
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

  async #slide(from: Square, to: Square): Promise<void> {
    const view = this.#pieces.get(from);
    if (view === undefined) {
      return;
    }
    this.#pieces.delete(from);
    this.#pieces.set(to, view);
    const target = cellCentre(squareToScreen(to, this.#orientation), SQUARE_PIXELS);
    await moveTo(this, view.text, target.x, target.y);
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
    await moveTo(this, view.text, home.x, home.y);
  }

  #squareOf(view: PieceView): Square | null {
    for (const [square, candidate] of this.#pieces) {
      if (candidate === view) {
        return square;
      }
    }
    return null;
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

  #redrawOverlay(): void {
    const graphics = this.#overlayGraphics;
    graphics.clear();

    if (this.#lastMove !== null) {
      graphics.fillStyle(LAST_MOVE_COLOUR, 0.35);
      this.#fillCell(graphics, this.#lastMove.from);
      this.#fillCell(graphics, this.#lastMove.to);
    }

    if (this.#selected !== null) {
      graphics.fillStyle(SELECTED_COLOUR, 0.45);
      this.#fillCell(graphics, this.#selected);
    }

    const selectedMoves =
      this.#selected === null ? undefined : this.#highlights.get(this.#selected);
    if (selectedMoves !== undefined) {
      for (const move of selectedMoves) {
        const quiet = move.capture === undefined;
        graphics.fillStyle(MARKER_COLOUR, quiet ? 0.28 : 0.5);
        const centre = cellCentre(squareToScreen(move.to, this.#orientation), SQUARE_PIXELS);
        if (quiet) {
          graphics.fillCircle(centre.x, centre.y, SQUARE_PIXELS * 0.16);
        } else {
          graphics.lineStyle(SQUARE_PIXELS * 0.09, MARKER_COLOUR, 0.55);
          graphics.strokeCircle(centre.x, centre.y, SQUARE_PIXELS * 0.42);
        }
      }
    }

    if (this.#dragTarget !== null && this.#draggedView !== undefined) {
      graphics.lineStyle(SQUARE_PIXELS * 0.07, MARKER_COLOUR, 0.7);
      const centre = cellCentre(squareToScreen(this.#dragTarget, this.#orientation), SQUARE_PIXELS);
      graphics.strokeCircle(centre.x, centre.y, SQUARE_PIXELS * 0.44);
    }

    if (this.#cursor !== null) {
      graphics.lineStyle(3, CURSOR_COLOUR, 0.95);
      const origin = cellOrigin(squareToScreen(this.#cursor, this.#orientation), SQUARE_PIXELS);
      graphics.strokeRect(origin.x + 2, origin.y + 2, SQUARE_PIXELS - 4, SQUARE_PIXELS - 4);
    }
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
}
