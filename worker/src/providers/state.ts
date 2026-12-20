/**
 * Building the provider-facing description of a position and its candidates.
 *
 * The server owns the position and the candidate set. This module turns the
 * server's {@link DecisionState} into the two shapes the providers accept -
 * a structured `state` object (TypeSafe, Cloudflare) and a compact text
 * rendering (OpenAI) - and turns each {@link LegalMove} into a description.
 *
 * The question and state are written for a judgment model, not as an LLM
 * prompt:
 *
 *  - the state contains only facts a person would use to judge the position,
 *    with named fields and no duplicate encodings (no separate FEN copy of
 *    the board);
 *  - counts the model would otherwise have to do - material, whether the
 *    side to move is in check, whether a candidate gives check or mate - are
 *    computed here from the authoritative position/move data;
 *  - each question asks one direct question and the criteria spell out the
 *    concrete facts of each legal move, without a preamble or a tactics list.
 *
 * The option name is always the move identifier, because the identifier is
 * what the server looks up after the answer returns.
 */

import type { DecisionState, JevStyle, LegalMove } from '@jevs-gambit/contracts';

/** Human-readable names for the pieces, keyed by the contracts' piece codes. */
const PIECE_NAMES: Record<LegalMove['piece'], string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/** Counts of the material on one side; kings are not material. */
export interface MaterialCounts {
  readonly pawns: number;
  readonly knights: number;
  readonly bishops: number;
  readonly rooks: number;
  readonly queens: number;
}

/** Named castling rights per side. */
export interface CastlingRights {
  readonly white: { readonly kingside: boolean; readonly queenside: boolean };
  readonly black: { readonly kingside: boolean; readonly queenside: boolean };
}

/**
 * The structured state object offered to TypeSafe and Cloudflare.
 *
 * Every field is a fact about the position a person would look at. Material
 * counts and check status are computed by code so the model is not asked to
 * count pieces or scan attack lines itself.
 */
export interface DecisionStatePayload {
  readonly sideToMove: 'white' | 'black';
  readonly inCheck: boolean;
  /** Eight rows of eight characters, rank 8 first. */
  readonly board: readonly string[];
  readonly boardLegend: string;
  readonly castlingRights: CastlingRights;
  readonly enPassantTarget: string | null;
  readonly moveNumber: number;
  readonly halfmoveClock: number;
  readonly recentMoves: readonly string[];
  readonly material: {
    readonly white: MaterialCounts;
    readonly black: MaterialCounts;
  };
}

const BOARD_LEGEND = 'rank 8 first, files a to h; uppercase = White, lowercase = Black, . = empty';

function emptyMaterial(): {
  pawns: number;
  knights: number;
  bishops: number;
  rooks: number;
  queens: number;
} {
  return { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 };
}

const MATERIAL_FIELDS: Readonly<Record<string, keyof MaterialCounts>> = {
  p: 'pawns',
  n: 'knights',
  b: 'bishops',
  r: 'rooks',
  q: 'queens',
};

/**
 * Counts the material on the board.
 *
 * The board rows are the same eight rows the state carries, so this is a
 * pure lookup - the model never has to count.
 */
export function countMaterial(board: readonly string[]): {
  readonly white: MaterialCounts;
  readonly black: MaterialCounts;
} {
  const white = emptyMaterial();
  const black = emptyMaterial();
  for (const row of board) {
    for (const square of row) {
      if (square === '.') {
        continue;
      }
      const field = MATERIAL_FIELDS[square.toLowerCase()];
      if (field === undefined) {
        // Kings are not material, so they are not counted.
        continue;
      }
      if (square === square.toUpperCase()) {
        white[field] += 1;
      } else {
        black[field] += 1;
      }
    }
  }
  return { white, black };
}

function castlingRights(castling: string): CastlingRights {
  return {
    white: {
      kingside: castling.includes('K'),
      queenside: castling.includes('Q'),
    },
    black: {
      kingside: castling.includes('k'),
      queenside: castling.includes('q'),
    },
  };
}

/** Builds the structured state payload from the server's decision state. */
export function buildStatePayload(state: DecisionState): DecisionStatePayload {
  const material = countMaterial(state.board);
  return {
    sideToMove: state.turn,
    inCheck: state.inCheck ?? false,
    board: state.board,
    boardLegend: BOARD_LEGEND,
    castlingRights: castlingRights(state.castling),
    enPassantTarget: state.enPassant === '-' ? null : state.enPassant,
    moveNumber: state.fullmoveNumber,
    halfmoveClock: state.halfmoveClock,
    recentMoves: state.recentSan,
    material: {
      white: material.white,
      black: material.black,
    },
  };
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatMaterial(counts: MaterialCounts): string {
  return [
    countLabel(counts.pawns, 'pawn', 'pawns'),
    countLabel(counts.knights, 'knight', 'knights'),
    countLabel(counts.bishops, 'bishop', 'bishops'),
    countLabel(counts.rooks, 'rook', 'rooks'),
    countLabel(counts.queens, 'queen', 'queens'),
  ].join(', ');
}

function describeCastling(castling: string): string {
  const rights: string[] = [];
  if (castling.includes('K')) rights.push('White kingside');
  if (castling.includes('Q')) rights.push('White queenside');
  if (castling.includes('k')) rights.push('Black kingside');
  if (castling.includes('q')) rights.push('Black queenside');
  return rights.length === 0 ? 'none' : rights.join(', ');
}

/**
 * Renders the position as compact plain text, for providers that take a
 * textual `input`.
 */
export function renderStateText(state: DecisionState): string {
  const material = countMaterial(state.board);
  const lines: string[] = [
    'Game: standard chess.',
    `Side to move: ${state.turn}.`,
    `Side to move in check: ${state.inCheck === true ? 'yes' : 'no'}.`,
    'Board (rank 8 first, uppercase = White, lowercase = Black, . = empty):',
    ...state.board,
    `Castling rights: ${describeCastling(state.castling)}`,
    `En passant target: ${state.enPassant === '-' ? 'none' : state.enPassant}`,
    `Move number: ${state.fullmoveNumber}`,
    `Halfmove clock: ${state.halfmoveClock}`,
    `Material: White ${formatMaterial(material.white)}; Black ${formatMaterial(material.black)}`,
  ];

  if (state.recentSan.length > 0) {
    lines.push(`Recent moves (SAN): ${state.recentSan.join(', ')}`);
  }

  return lines.join('\n');
}

/**
 * Concise, single-goal questions per style.
 *
 * The style changes the one judgment the model is asked for, not the state
 * or the factual criteria. Wording stays short and direct: a question is not
 * an LLM prompt, and output-format or "consider these ideas" preambles only
 * add noise.
 */
const STYLE_QUESTIONS: Readonly<Record<JevStyle, (side: string) => string>> = {
  balanced: (side) => `Which legal chess move is strongest for ${side}?`,
  defensive: (side) => `Which legal chess move is the safest and most defensive for ${side}?`,
  aggressive: (side) => `Which legal chess move is the strongest attacking move for ${side}?`,
};

/** Builds the choice question's instructions for a style. */
export function buildInstructions(state: DecisionState, style: JevStyle = 'balanced'): string {
  const side = state.turn === 'white' ? 'White' : 'Black';
  return STYLE_QUESTIONS[style](side);
}

/**
 * The named facts of one candidate move.
 *
 * Only present facts are included, so an option reads as a concrete move:
 * a quiet pawn push has no capture/check fields, while a mating capture
 * names the captured piece and the mate.
 */
export interface MoveCriteria {
  readonly san: string;
  readonly piece: string;
  readonly from: string;
  readonly to: string;
  readonly capture?: true;
  readonly capturedPiece?: string;
  readonly promotion?: string;
  readonly castling?: 'kingside' | 'queenside';
  readonly enPassant?: true;
  readonly check?: true;
  readonly checkmate?: true;
}

function isEnPassant(move: LegalMove): boolean {
  return move.flags?.includes('e') === true;
}

function capturedPieceOf(move: LegalMove): string | undefined {
  if (move.capture !== undefined) {
    return PIECE_NAMES[move.capture];
  }
  // An en passant capture removes the opponent's pawn from the adjacent
  // square. The contract normally carries `capture: 'p'` too, but deriving
  // it from the flag keeps the description complete for either encoding.
  return isEnPassant(move) ? PIECE_NAMES.p : undefined;
}

function castlingSideOf(move: LegalMove): 'kingside' | 'queenside' | undefined {
  if (move.flags?.includes('K') === true) {
    return 'kingside';
  }
  if (move.flags?.includes('Q') === true) {
    return 'queenside';
  }
  return undefined;
}

/**
 * Derives check and checkmate from the engine-provided SAN.
 *
 * `chess-core` takes SAN from chess.js, which suffixes a checking move with
 * `+` and a mating move with `#`. The provider layer therefore gets the
 * engine's own check/mate facts without running a second chess engine or a
 * heuristic search.
 */
function checkFacts(move: LegalMove): { readonly check?: true; readonly checkmate?: true } {
  const checkmate = move.san.endsWith('#');
  const check = checkmate || move.san.endsWith('+');
  return {
    ...(check ? { check: true as const } : {}),
    ...(checkmate ? { checkmate: true as const } : {}),
  };
}

/** Builds the structured criteria object for one candidate move. */
export function moveCriteria(move: LegalMove): MoveCriteria {
  const captured = capturedPieceOf(move);
  const promotion = move.promotion === undefined ? undefined : PIECE_NAMES[move.promotion];
  const castling = castlingSideOf(move);

  return {
    san: move.san,
    piece: PIECE_NAMES[move.piece],
    from: move.from,
    to: move.to,
    ...(captured === undefined ? {} : { capture: true as const, capturedPiece: captured }),
    ...(promotion === undefined ? {} : { promotion }),
    ...(castling === undefined ? {} : { castling }),
    ...(isEnPassant(move) ? { enPassant: true as const } : {}),
    ...checkFacts(move),
  };
}

/**
 * Describes a candidate move in words for string-criteria providers.
 *
 * Example: `c5 - pawn from c7 to c5`.
 */
export function describeMove(move: LegalMove): string {
  const details: string[] = [
    `${move.san} - ${PIECE_NAMES[move.piece]} from ${move.from} to ${move.to}`,
  ];

  if (move.promotion !== undefined) {
    details.push(`promoting to ${PIECE_NAMES[move.promotion]}`);
  }
  const captured = capturedPieceOf(move);
  if (captured !== undefined) {
    details.push(isEnPassant(move) ? `capturing ${captured} en passant` : `capturing ${captured}`);
  }
  const castling = castlingSideOf(move);
  if (castling !== undefined) {
    details.push(`castling ${castling}`);
  }
  const facts = checkFacts(move);
  if (facts.checkmate === true) {
    details.push('checkmate');
  } else if (facts.check === true) {
    details.push('check');
  }

  return details.join(', ');
}

/**
 * Builds the `criteria` map used by the Cloudflare choice question:
 * option name → description, where the option name is the move identifier.
 */
export function buildCriteria(moves: readonly LegalMove[]): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const move of moves) {
    criteria[move.id] = describeMove(move);
  }
  return criteria;
}

/**
 * Stable FNV-1a hash used only to order TypeSafe options.
 *
 * Jev can lean toward the first option in a Choice, and chess.js generates
 * legal moves pawn-first. Sorting by a hash of the position and move id
 * makes the option order deterministic for a position, independent of the
 * server's candidate order, and spread across all moves instead of
 * systematically putting one class of move first.
 */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function optionOrderKey(fen: string, moveId: string): string {
  return `${fnv1a(`${fen}|${moveId}`).toString(16).padStart(8, '0')}:${moveId}`;
}

/**
 * Builds the structured `criteria` map used by the TypeSafe Jev question.
 *
 * Every key is the move identifier - the server validates the answer
 * against that same identifier set - and every value is a structured object
 * naming the concrete facts of that move. The ordering is position-seeded
 * and deterministic so the model's first-option bias is not tied to the
 * engine's move-generation order.
 */
export function buildJevCriteria(
  state: DecisionState,
  moves: readonly LegalMove[],
): Record<string, MoveCriteria> {
  const ordered = [...moves].sort((left, right) =>
    optionOrderKey(state.fen, left.id).localeCompare(optionOrderKey(state.fen, right.id)),
  );
  const criteria: Record<string, MoveCriteria> = {};
  for (const move of ordered) {
    criteria[move.id] = moveCriteria(move);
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
