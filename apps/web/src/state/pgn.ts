/**
 * PGN export.
 *
 * The move list the server sends is the authoritative history, so the
 * export is rebuilt from it: the line is replayed through the rules engine
 * and the engine's own PGN writer produces the movetext. Nothing is
 * written by hand, so the export cannot disagree with the game.
 *
 * The one thing the engine cannot know is the **result**. The engine knows
 * the rules, so it knows about checkmate and stalemate; it does not know
 * that a player resigned. The server does know, and the server is
 * authoritative, so the result token in the export is the server's.
 */

import { DEFAULT_POSITION, replayGame } from '@jevs-gambit/chess-core';
import type { GameStatus, PlayedMove, TerminationKind } from '@jevs-gambit/contracts';

/** The PGN result token for a game result. */
export function pgnResultToken(result: GameStatus['result']): string {
  switch (result) {
    case 'white':
      return '1-0';
    case 'black':
      return '0-1';
    case 'draw':
      return '1/2-1/2';
    default:
      return '*';
  }
}

/** Whether a token is one of the four result tokens of the PGN grammar. */
function isResultToken(value: string): boolean {
  return value === '1-0' || value === '0-1' || value === '1/2-1/2' || value === '*';
}

/**
 * Replaces the result of a PGN.
 *
 * A PGN carries the result twice — in the `Result` tag of the header and
 * as the last token of the movetext — and section 8.2.6 of the PGN
 * specification requires the two to agree. Both are replaced together.
 */
export function withResult(pgn: string, token: string): string {
  const withHeader = pgn.replace(/^\[Result "[^"]*"\]$/m, `[Result "${token}"]`);
  return withTrailingToken(withHeader, token);
}

/** Replaces the last whitespace-separated token of a text. */
function withTrailingToken(text: string, token: string): string {
  const match = /\S+\s*$/.exec(text);
  if (match === null) {
    return `${text.trimEnd()} ${token}`;
  }
  const last = match[0].trim();
  if (!isResultToken(last)) {
    return `${text.trimEnd()} ${token}`;
  }
  return `${text.slice(0, text.length - last.length)}${token}`;
}

/**
 * Adds the termination tag.
 *
 * `Termination` is a standard PGN tag pair, and it is what tells a reader
 * that a game ended by resignation rather than by checkmate — which the
 * movetext alone cannot say.
 */
export function withTermination(pgn: string, termination: TerminationKind | undefined): string {
  if (termination === undefined) {
    return pgn;
  }
  if (/^\[Termination "/m.test(pgn)) {
    return pgn;
  }
  const tag = `[Termination "${termination}"]`;
  if (/^\[Result "/m.test(pgn)) {
    return pgn.replace(/^\[Result "/m, `${tag}\n[Result "`);
  }
  return `${tag}\n${pgn}`;
}

/**
 * Exports the game as PGN.
 *
 * The history is the server's; the result is the server's; the movetext is
 * the rules engine's. A history that cannot be replayed is a bug somewhere
 * upstream, and the error is allowed to travel upwards rather than being
 * papered over with a half-written file.
 */
export function exportPgn(history: readonly PlayedMove[], status: GameStatus): string {
  const game = replayGame(
    DEFAULT_POSITION,
    history.map((move) => ({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    })),
  );
  const raw = game.pgn();
  const token = pgnResultToken(status.result);
  return withTermination(withResult(raw, token), status.termination?.kind);
}

/**
 * The file name for an export.
 *
 * It names the game and the branch and nothing else: no token, no key, no
 * provider credential of any kind.
 */
export function pgnFileName(gameId: string, branchId: string): string {
  return `jevs-gambit-${safePart(gameId)}-${safePart(branchId)}.pgn`;
}

/** Keeps only the characters that are safe in a file name. */
function safePart(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, '-');
  return cleaned === '' ? 'game' : cleaned;
}
