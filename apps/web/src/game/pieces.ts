/**
 * Drawing the pieces.
 *
 * The pieces are Unicode chess characters rendered as Phaser text objects.
 * Text is used rather than sprites because a text object re-renders itself
 * whenever the font size changes, which keeps the pieces crisp at any board
 * size without a bitmap to regenerate.
 */

import type Phaser from 'phaser';

import type { Color, Piece } from '@jevs-gambit/contracts';

import { glyphFor } from './glyphs.js';

/**
 * The font stack used for the pieces.
 *
 * The first fonts that cover the Unicode chess block are listed first. The
 * generic `serif` at the end is only reached when nothing else does, and in
 * that case the fallback letters are used instead.
 */
export const PIECE_FONT_STACK =
  '"DejaVu Sans", "Noto Sans Symbols 2", "Noto Sans Symbols", "Segoe UI Symbol", "Apple Symbols", "Symbola", serif';

/** The font stack used for the letter fallback. */
export const LETTER_FONT_STACK = '"DejaVu Serif", Georgia, "Times New Roman", serif';

/** The colour of a white piece. */
export const WHITE_PIECE_COLOR = '#f7f2e4';
/** The colour of a black piece. */
export const BLACK_PIECE_COLOR = '#1c1c24';
/** The outline of a white piece. */
export const WHITE_PIECE_STROKE = '#141419';
/** The outline of a black piece. */
export const BLACK_PIECE_STROKE = '#efe7d6';

/**
 * Whether the browser can draw the Unicode chess characters.
 *
 * The check compares the rendered pixels of a chess character with those of
 * a private-use character, which no font provides. If they are identical,
 * the chess character was drawn as the same "missing glyph" box and the
 * letter fallback is used instead.
 */
export function detectUnicodeGlyphSupport(fontFamily: string = PIECE_FONT_STACK): boolean {
  if (typeof document === 'undefined') {
    return true;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    return true;
  }
  context.font = `32px ${fontFamily}`;
  // A private-use character: no font is required to provide one, so it is
  // drawn as the "missing glyph" box that a font without the chess block
  // would draw for the chess characters too.
  const missing = rasterise(context, '\uE05F');
  const blackKing = rasterise(context, '♚');
  const whiteKing = rasterise(context, '♔');
  return missing !== blackKing && missing !== whiteKing;
}

function rasterise(context: CanvasRenderingContext2D, character: string): string {
  context.clearRect(0, 0, 48, 48);
  context.fillStyle = '#000000';
  context.textBaseline = 'top';
  context.fillText(character, 4, 4);
  const data = context.getImageData(0, 0, 48, 48).data;
  let signature = '';
  for (let index = 3; index < data.length; index += 4) {
    signature += String.fromCharCode(data[index] ?? 0);
  }
  return signature;
}

/** The style a piece is drawn with. */
export interface PieceStyle {
  readonly color: string;
  readonly stroke: string;
  readonly strokeThickness: number;
}

/** The style of a piece of the given colour. */
export function pieceStyle(color: Color): PieceStyle {
  return color === 'white'
    ? { color: WHITE_PIECE_COLOR, stroke: WHITE_PIECE_STROKE, strokeThickness: 3 }
    : { color: BLACK_PIECE_COLOR, stroke: BLACK_PIECE_STROKE, strokeThickness: 2 };
}

/**
 * Create the text object that draws a piece.
 *
 * The object is created at the origin; the caller positions it.
 */
export function createPieceText(
  scene: Phaser.Scene,
  color: Color,
  piece: Piece,
  fontSize: number,
  unicode: boolean,
): Phaser.GameObjects.Text {
  const style = pieceStyle(color);
  const text = scene.add.text(0, 0, glyphFor(piece, color, unicode), {
    fontFamily: unicode ? PIECE_FONT_STACK : LETTER_FONT_STACK,
    fontSize: `${Math.round(fontSize)}px`,
    color: style.color,
    stroke: style.stroke,
    strokeThickness: style.strokeThickness,
  });
  text.setOrigin(0.5, 0.5);
  return text;
}

/**
 * Change the piece a text object draws, in place.
 *
 * Used for promotion, where the piece keeps its square but changes its type.
 */
export function setPieceGlyph(
  text: Phaser.GameObjects.Text,
  color: Color,
  piece: Piece,
  unicode: boolean,
): void {
  text.setText(glyphFor(piece, color, unicode));
}
