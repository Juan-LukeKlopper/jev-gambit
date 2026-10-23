/**
 * Fivefold repetition — automatic termination, claim semantics and the
 * position identity that drives it (ADR-014, CHESS-P2-006).
 *
 * FIDE 9.6b: a game is drawn when the same position — piece placement, side
 * to move, castling rights and a *playable* en-passant target — occurs for
 * the fifth time. Threefold stays claimable for occurrences three and four.
 *
 * These tests fail on purpose before the rules layer implements the rule.
 */

import { gameStatusSchema } from '@jevs-gambit/contracts';
import type { TerminationKind } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  createGame,
  DEFAULT_POSITION,
  replayGame,
  type ChessGame,
  type ReplayMove,
} from '../src/index.js';
import { parseMoveId } from '../src/moves.js';

/** Shuffling both knights out and home again restores the position: 4 plies. */
const KNIGHT_CYCLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];

/**
 * Knights shimmy out of the corners' way, rooks leave home and return: same
 * placement after 8 plies, but both queenside rights are lost for good.
 */
const ROOK_CYCLE = ['b1c3', 'b8c6', 'a1b1', 'a8b8', 'b1a1', 'b8a8', 'c3b1', 'c6b8'];

/** Play a list of move identifiers, failing loudly if one is refused. */
function play(game: ChessGame, ids: readonly string[]): void {
  for (const id of ids) {
    const outcome = game.moveById(id);
    expect(outcome.ok, `move ${id} from ${game.fen}`).toBe(true);
  }
}

/** The move list of `count` full knight cycles. */
function knightCycles(count: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push(...KNIGHT_CYCLE);
  }
  return ids;
}

/** Break a move identifier into a reusable replay move. */
function replayMove(id: string): ReplayMove {
  const parsed = parseMoveId(id);
  if (parsed === null) {
    throw new Error(`bad move id: ${id}`);
  }
  if (parsed.promotion === undefined) {
    return { from: parsed.from, to: parsed.to };
  }
  return { from: parsed.from, to: parsed.to, promotion: parsed.promotion };
}

describe('fivefold repetition (automatic by FIDE 9.6b)', () => {
  it('does not end the game before the fifth occurrence', () => {
    const cases: readonly {
      readonly rounds: number;
      readonly occurrences: number;
      readonly threefoldClaimable: boolean;
    }[] = [
      { rounds: 0, occurrences: 1, threefoldClaimable: false },
      { rounds: 1, occurrences: 2, threefoldClaimable: false },
      { rounds: 2, occurrences: 3, threefoldClaimable: true },
      { rounds: 3, occurrences: 4, threefoldClaimable: true },
    ];
    for (const { rounds, occurrences, threefoldClaimable } of cases) {
      const game = createGame();
      play(game, knightCycles(rounds));

      expect(game.status.over, `${occurrences} occurrences must not end the game`).toBe(false);
      expect(game.status.claimable?.threefoldRepetition, `${occurrences} occurrences`).toBe(
        threefoldClaimable,
      );
    }
  });

  it('ends the game automatically at the fifth occurrence', () => {
    const game = createGame();
    play(game, knightCycles(4));

    const status = game.status;
    expect(status.over).toBe(true);
    expect(status.result).toBe('draw');
    expect(status.termination?.kind).toBe('fivefold-repetition');
    expect(status.termination?.automatic).toBe(true);
    expect(status.termination?.winner).toBeUndefined();
    expect(status.claimable).toEqual({ threefoldRepetition: false, fiftyMoveRule: false });
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
  });

  it('offers no moves once the fifth occurrence ends the game', () => {
    const game = createGame();
    play(game, knightCycles(4));

    expect(game.legalMoves()).toHaveLength(0);
    expect(game.legalMoveIds()).toHaveLength(0);
    expect(game.hasLegalMoveId('e2e4')).toBe(false);
    expect(game.moveById('e2e4')).toEqual({ ok: false, reason: 'unknown-move' });
  });

  it('counts occurrences across a rising half-move clock', () => {
    const game = createGame();
    play(game, knightCycles(4));
    const fields = game.fen.split(' ');
    expect(fields[4]).toBe('16');
    expect(game.status.termination?.kind).toBe('fivefold-repetition');
  });

  it('exports the draw with its result headers intact', () => {
    const game = createGame();
    play(game, knightCycles(4));

    expect(game.pgn()).toContain('Result "1/2-1/2"');
    expect(game.history()).toHaveLength(16);
    expect(game.sanHistory()).toHaveLength(16);
  });
});

describe('the branch-local history decides (other branches never count)', () => {
  it('ends only the branch whose own history holds the fifth occurrence', () => {
    // A quiet branch reaches the position four times and is still playing.
    const quiet = replayGame(DEFAULT_POSITION, knightCycles(3).map(replayMove));
    expect(quiet.status.over).toBe(false);
    expect(quiet.status.claimable?.threefoldRepetition).toBe(true);

    // Replaying the same line in further sibling branches adds occurrences
    // to *their* lines, not to the first one's.
    for (const index of [0, 1, 2, 3]) {
      const sibling = replayGame(DEFAULT_POSITION, knightCycles(3).map(replayMove));
      expect(sibling.status.over, `sibling branch ${index} must be unaffected`).toBe(false);
    }

    // Within one branch, the fifth occurrence ends that branch's game.
    const finished = replayGame(DEFAULT_POSITION, knightCycles(4).map(replayMove));
    expect(finished.status.over).toBe(true);
    expect(finished.status.termination?.kind).toBe('fivefold-repetition');
  });

  it('a sibling that forked off after four occurrences stays open', () => {
    // The main line arrives at the fifth occurrence and ends.
    const main = replayGame(DEFAULT_POSITION, knightCycles(4).map(replayMove));
    expect(main.status.over).toBe(true);

    // A sibling shares the prefix but then tries a different knight before
    // the position can repeat again: four occurrences, then a fresh one.
    const sibling = replayGame(DEFAULT_POSITION, [...knightCycles(3), 'b1c3'].map(replayMove));
    expect(sibling.status.over, 'sibling must not inherit the main line occurrences').toBe(false);
    expect(sibling.status.claimable?.threefoldRepetition).toBe(false);
  });
});

describe('the position identity (placement, turn, castling rights, en passant)', () => {
  it('separates an unchanged placement with changed castling rights', () => {
    // Rooks leave home and return: the placement matches the start position
    // again, but the queenside rights are gone — a different position.
    const reduced = createGame();
    play(reduced, ROOK_CYCLE);
    const fields = reduced.fen.split(' ');
    expect(fields[0]).toBe(DEFAULT_POSITION.split(' ')[0]);
    expect(fields[2]).toBe('Kk');

    // A knight cycle now repeats the *reduced* identity, not the start's.
    play(reduced, KNIGHT_CYCLE);
    expect(reduced.status.over).toBe(false);

    // Whereas the branch with untouched rights has already ended.
    const pure = createGame();
    play(pure, knightCycles(4));
    expect(pure.status.over).toBe(true);
  });

  it('ends a rights-reduced line by its own fifth occurrence', () => {
    // The rights change after eight plies and never come back; the reduced
    // identity then needs five occurrences of its own: knights cycle home
    // every four plies, so the fifth arrives at 8 + 16 = 24 plies.
    const reduced = createGame();
    play(reduced, [...ROOK_CYCLE, ...knightCycles(4)]);
    expect(reduced.status.over).toBe(true);
    expect(reduced.status.termination?.kind).toBe('fivefold-repetition');
    expect(reduced.history()).toHaveLength(24);

    // Twenty plies in it only reached its fourth occurrence: open game.
    const pending = createGame();
    play(pending, [...ROOK_CYCLE, ...knightCycles(3)]);
    expect(pending.status.over).toBe(false);
    expect(pending.status.claimable?.threefoldRepetition).toBe(true);
  });

  it('does not let an unplayable en passant target split the identity (FIDE 9.2.3)', () => {
    // The pinned target d3 cannot actually be played, so it contributes
    // nothing to the identity: both FENs normalize to the same position.
    const withPhantom = createGame('8/8/8/8/k2Pp2Q/8/8/K7 b - d3 0 1');
    const without = createGame('8/8/8/8/k2Pp2Q/8/8/K7 b - - 0 1');
    expect(withPhantom.fen.split(' ').slice(0, 4).join(' ')).toBe(
      without.fen.split(' ').slice(0, 4).join(' '),
    );
    expect(withPhantom.fen.split(' ')[3]).toBe('-');
  });

  it('does not let a playable en passant target merge identities (FIDE 9.2.3)', () => {
    // Here exd3 is legal, so the double-push state is its own position.
    const withEp = createGame('8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1');
    const without = createGame('8/8/8/3k4/3Pp3/8/8/3K4 b - - 0 1');
    const withFields = withEp.fen.split(' ');
    const withoutFields = without.fen.split(' ');
    expect(withFields[3]).toBe('d3');
    expect(withoutFields[3]).toBe('-');
    expect(withFields.slice(0, 4).join(' ')).not.toBe(withoutFields.slice(0, 4).join(' '));
  });
});

/**
 * Compile-time receipt: `fivefold-repetition` exists as a termination kind in
 * the contract. If the enum ever loses the member, `Extract` resolves to
 * `never` and this assignment fails to typecheck.
 */
type FivefoldIsKind = [Extract<TerminationKind, 'fivefold-repetition'>] extends [
  'fivefold-repetition',
]
  ? true
  : false;
const FIVEFOLD_IN_CONTRACT: FivefoldIsKind = true;

describe('precedence with the other automatic ends (FIDE 9.6a vs 9.6b)', () => {
  it('declares the kind in the contract union', () => {
    expect(FIVEFOLD_IN_CONTRACT).toBe(true);
  });

  it('seventy-five moves wins when both rules fire on the same position', () => {
    // The clock starts at 134; after exactly four knight cycles it reaches
    // 150 on the same ply that brings the fifth occurrence. 9.6a ends it.
    const game = createGame('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 134 1');
    play(game, knightCycles(4));
    expect(game.status.over).toBe(true);
    expect(game.status.termination?.kind).toBe('seventy-five-move-rule');
    expect(gameStatusSchema.safeParse(game.status).success).toBe(true);
  });

  it('fivefold wins when only the repetition threshold is reached', () => {
    const game = createGame('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 1 1');
    play(game, knightCycles(4));
    expect(game.status.over).toBe(true);
    expect(game.status.termination?.kind).toBe('fivefold-repetition');
  });
});
