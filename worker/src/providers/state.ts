/**
 * Building the provider-facing description of a position.
 *
 * The server owns the position and the candidate set. This module turns the
 * server's {@link DecisionState} into the two shapes the providers accept —
 * a structured `state` object (TypeSafe, Cloudflare) and a compact text
 * rendering (OpenAI) — and turns each {@link LegalMove} into a
 * human-readable description.
 *
 * The description matters: the option *name* is the move identifier, because
 * the identifier is what the server looks up. But a model should not have to
 * parse `c7c5` to understand the move, so every option also carries the SAN,
 * the piece, the origin square and the destination square.
 */

import type { DecisionState, LegalMove } from '@jevs-gambit/contracts';

/** Human-readable names for the pieces, keyed by the contracts' piece codes. */
const PIECE_NAMES: Record<LegalMove['piece'], string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/**
 * The structured state object offered to TypeSafe and Cloudflare.
 *
 * It carries the board as eight rows *and* the FEN, so a model can read the
 * board directly instead of having to decode FEN notation.
 */
export interface DecisionStatePayload {
  readonly game: 'chess';
  readonly turn: 'white' | 'black';
  /** Eight rows of eight characters, rank 8 first; upper case is White. */
  readonly board: readonly string[];
  readonly castling: string;
  readonly enPassant: string;
  readonly fen: string;
  readonly lastMoves: readonly string[];
  readonly moveNumber: number;
}

/** Builds the structured state payload from the server's decision state. */
export function buildStatePayload(state: DecisionState): DecisionStatePayload {
  return {
    game: 'chess',
    turn: state.turn,
    board: state.board,
    castling: state.castling,
    enPassant: state.enPassant,
    fen: state.fen,
    lastMoves: state.recentSan,
    moveNumber: state.fullmoveNumber,
  };
}

/**
 * Renders the position as compact plain text, for providers that take a
 * textual `input`.
 */
export function renderStateText(state: DecisionState): string {
  const lines: string[] = [
    'Game: standard chess.',
    `Side to move: ${state.turn}.`,
    'Board (rank 8 first, uppercase = White):',
    ...state.board,
    `FEN: ${state.fen}`,
    `Castling rights: ${state.castling === '' ? 'none' : state.castling}`,
    `En passant target: ${state.enPassant}`,
    `Halfmove clock: ${state.halfmoveClock}`,
    `Fullmove number: ${state.fullmoveNumber}`,
  ];

  if (state.recentSan.length > 0) {
    lines.push(`Recent moves (SAN): ${state.recentSan.join(', ')}`);
  }

  return lines.join('\n');
}

/**
 * The instruction shown next to the question.
 *
 * It is deliberately explicit that the options are exhaustive and that the
 * model must pick exactly one of them.
 */
export function buildInstructions(state: DecisionState): string {
  const side = state.turn === 'white' ? 'White' : 'Black';
  return (
    `Which legal chess move should ${side} play next? ` +
    'Choose exactly one of the listed options. ' +
    'The options are all and only the legal moves in this position.'
  );
}

/**
 * Describes a candidate move in words.
 *
 * Example: `c5 — pawn from c7 to c5`.
 */
export function describeMove(move: LegalMove): string {
  const details: string[] = [
    `${move.san} — ${PIECE_NAMES[move.piece]} from ${move.from} to ${move.to}`,
  ];

  if (move.promotion !== undefined) {
    details.push(`promoting to ${PIECE_NAMES[move.promotion]}`);
  }
  if (move.capture !== undefined) {
    details.push(`capturing ${PIECE_NAMES[move.capture]}`);
  } else if (move.flags?.includes('e') === true) {
    details.push('en passant capture');
  }
  if (move.flags?.includes('K') === true || move.flags?.includes('Q') === true) {
    details.push('castling');
  }

  return details.join(', ');
}

/**
 * Builds the `criteria` map used by the TypeSafe and Cloudflare choice
 * questions: option name → description, where the option name is the move
 * identifier.
 */
export function buildCriteria(moves: readonly LegalMove[]): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const move of moves) {
    criteria[move.id] = describeMove(move);
  }
  return criteria;
}

/** One choice option, as offered to the OpenAI Decisions API. */
export interface ChoiceOption {
  readonly value: string;
  readonly description: string;
}

/**
 * Builds the `choices` array used by the OpenAI choice question: option
 * value → description, where the option value is the move identifier.
 */
export function buildChoices(moves: readonly LegalMove[]): ChoiceOption[] {
  return moves.map((move) => ({ value: move.id, description: describeMove(move) }));
}
