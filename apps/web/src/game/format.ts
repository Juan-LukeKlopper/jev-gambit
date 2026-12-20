/**
 * Turning game state into sentences.
 *
 * Everything the interface says to the player is produced here, so the
 * wording can be tested and so the screen reader and the visible panels
 * always agree.
 */

import type {
  Alternative,
  Color,
  GameStatus,
  PlayedMove,
  TerminationKind,
} from '@jevs-gambit/contracts';

/** The pieces of state the status line depends on. */
export interface StatusInput {
  readonly turn: Color;
  readonly humanColor: Color;
  readonly thinking: boolean;
  readonly over: boolean;
  readonly result: GameResult | undefined;
  readonly termination: TerminationKind | undefined;
}

/** The result of a finished game. */
export type GameResult = 'white' | 'black' | 'draw';

const TERMINATION_LABELS: Readonly<Record<TerminationKind, string>> = {
  checkmate: 'by checkmate',
  stalemate: 'by stalemate',
  'insufficient-material': 'by insufficient material',
  'threefold-repetition': 'by threefold repetition',
  'fifty-move-rule': 'by the fifty-move rule',
  'fivefold-repetition': 'by fivefold repetition',
  'seventy-five-move-rule': 'by the seventy-five-move rule',
  resignation: 'by resignation',
  timeout: 'on time',
  abandoned: 'abandoned',
  'move-limit': 'on the move limit',
  'budget-exhausted': 'out of budget',
};

/** The name of a colour, as the player sees it. */
export function colorName(color: Color): string {
  return color === 'white' ? 'White' : 'Black';
}

/** The name of the side the player is playing. */
export function sideName(color: Color): string {
  return color === 'white' ? 'White' : 'Black';
}

/** The one-line summary of who may move. */
export function formatStatusLine(input: StatusInput): string {
  if (input.over) {
    return formatResult(input.result, input.termination);
  }
  if (input.thinking) {
    return 'Jev is thinking...';
  }
  const mover = colorName(input.turn);
  if (input.turn === input.humanColor) {
    return `Your move - ${mover} to play`;
  }
  return `Jev to move - ${mover} to play`;
}

/** The sentence shown when the game is over. */
export function formatResult(
  result: GameResult | undefined,
  termination: TerminationKind | undefined,
): string {
  const outcome =
    result === 'white'
      ? 'White wins'
      : result === 'black'
        ? 'Black wins'
        : result === 'draw'
          ? 'Draw'
          : 'Game over';
  if (termination === undefined) {
    return outcome;
  }
  return `${outcome} ${TERMINATION_LABELS[termination]}`;
}

/** The status of a finished game, taken straight from the server. */
export function describeStatus(status: GameStatus): string {
  if (!status.over) {
    return 'The game is still on.';
  }
  return formatResult(status.result, status.termination?.kind);
}

/** One row of the move list: a full move and the reply to it. */
export interface HistoryRow {
  readonly number: number;
  readonly white: string;
  readonly black: string | null;
}

/** Group a move history into rows of white move and black reply. */
export function formatHistoryRows(history: readonly PlayedMove[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (let index = 0; index < history.length; index += 2) {
    const white = history[index];
    if (white === undefined) {
      continue;
    }
    const black = history[index + 1];
    rows.push({ number: Math.floor(index / 2) + 1, white: white.san, black: black?.san ?? null });
  }
  return rows;
}

/** The plain-text move list, as it would be read out. */
export function formatHistoryText(history: readonly PlayedMove[]): string {
  if (history.length === 0) {
    return 'No moves yet.';
  }
  const rows = formatHistoryRows(history);
  const parts = rows.map((row) =>
    row.black === null ? `${row.number}. ${row.white}` : `${row.number}. ${row.white} ${row.black}`,
  );
  return parts.join(' ');
}

/** The announcement for the most recent move. */
export function formatLastMove(history: readonly PlayedMove[]): string {
  const last = history[history.length - 1];
  if (last === undefined) {
    return 'No moves yet.';
  }
  return `Last move: ${last.san}`;
}

/**
 * A short label for one of the model's alternatives.
 *
 * The number is the model's preference between the legal moves it was
 * offered. It is not a chance of winning, and is never described as one.
 */
export function formatAlternative(alternative: Alternative): string {
  const percent = Math.round(alternative.probability * 100);
  return `${alternative.san} - ${percent}% preference`;
}
