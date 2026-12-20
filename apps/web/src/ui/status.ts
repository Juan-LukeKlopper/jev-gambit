/**
 * The status line, in the provider's own words.
 *
 * The rules layer's own status line names "Jev" for every provider, which
 * is a false attribution when the mock is playing. This module builds the
 * line from the provider's label instead, so the interface always names the
 * model that is actually answering.
 */

import type { Color, TerminationKind } from '@jevs-gambit/contracts';

import { formatResult, type GameResult } from '../game/format.js';

/** The pieces of state the status line depends on. */
export interface StatusLineInput {
  /** Whose turn it is. */
  readonly turn: Color;
  /** The side the player is playing. */
  readonly humanColor: Color;
  /** True while the model is choosing a move. */
  readonly thinking: boolean;
  /** True when the game is over. */
  readonly over: boolean;
  /** The result, when the game is over. */
  readonly result: GameResult | undefined;
  /** How the game ended, when it has. */
  readonly termination: TerminationKind | undefined;
  /** The short name of the provider that is playing, e.g. "Jev". */
  readonly shortName: string;
}

/**
 * The one-line summary of who may move.
 *
 * The words "Your move" are kept exactly as they were: a player - and a
 * screen reader - relies on them.
 */
export function providerStatusLine(input: StatusLineInput): string {
  if (input.over) {
    return formatResult(input.result, input.termination);
  }
  if (input.thinking) {
    return `${input.shortName} is thinking...`;
  }
  const mover = input.turn === 'white' ? 'White' : 'Black';
  if (input.turn === input.humanColor) {
    return `Your move - ${mover} to play`;
  }
  return `${input.shortName} to move - ${mover} to play`;
}

/**
 * The note that says the side to move is in check.
 *
 * The check is not in the server's status, so it is worked out from the
 * authoritative position by the rules engine the browser already keeps.
 * Nothing is invented: the note appears only when the engine says the side
 * to move is in check.
 */
export function describeCheck(inCheck: boolean, turn: Color): string {
  if (!inCheck) {
    return '';
  }
  const side = turn === 'white' ? 'White' : 'Black';
  return `${side} is in check.`;
}

/**
 * The note about a draw that could be claimed.
 *
 * Claiming is not implemented in the API (ADR-014), so this is advisory
 * text and never a control.
 */
export function describeClaimable(claimable: GameStatusClaimable | undefined): string {
  if (claimable === undefined) {
    return '';
  }
  const notes: string[] = [];
  if (claimable.threefoldRepetition) {
    notes.push('a draw by threefold repetition can be claimed');
  }
  if (claimable.fiftyMoveRule) {
    notes.push('a draw by the fifty-move rule can be claimed');
  }
  if (notes.length === 0) {
    return '';
  }
  const list =
    notes.length === 1
      ? notes[0]
      : `${notes.slice(0, -1).join(', ')} and ${notes[notes.length - 1]}`;
  return `By the rules, ${list}. The server does not record a claim.`;
}

/** The claimable-draw flags the server reports. */
export interface GameStatusClaimable {
  readonly threefoldRepetition: boolean;
  readonly fiftyMoveRule: boolean;
}
