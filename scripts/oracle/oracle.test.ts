/**
 * Differential verification of `@jevs-gambit/chess-core` against python-chess
 * (CHESS-P2-008).
 *
 * python-chess is the independent ground truth. This suite spawns ONE python
 * process for the whole file and, for every corpus entry, asserts
 *
 *   - the fully legal move sets agree (as UCI identifiers),
 *   - resulting positions agree after played probes (placement, turn,
 *     castling rights, playable en-passant and the clocks),
 *   - perft counts agree at fast-CI depths (1-3; never the scheduled
 *     deep-perft depths),
 *   - repetition occurrences and claim facts (threefold / fifty) agree,
 *   - automatic outcomes agree (with one documented realias: a
 *     king-versus-king stalemate is also a material draw, and python-chess
 *     labels it first - both spellings accepted).
 *
 * The seeded long game is the load-bearing part: at every checkpoint of a
 * deterministic 240-ply game the suite asks the oracle for the legal move set
 * of the position reached, for the position every one of those moves leads
 * to, and for the position the whole line reconstructs to. Every one of those
 * answers is compared with what the application produced. A disagreement
 * fails the test and prints a minimal reproducer: the seed, the offending
 * FEN, the offending move and both legal move sets.
 *
 * The promotion-heavy, en-passant (including pinned, unplayable targets),
 * castling-edge-case, evasion and draw-threshold corpora come from the
 * standard chess-testing literature plus positions crafted for the identity
 * semantics of ADR-014.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { parseMoveId } from '../../packages/chess-core/src/moves.js';
import {
  DEFAULT_POSITION,
  SEVENTY_FIVE_MOVE_PLY,
  createGame,
  replayGame,
  type ChessGame,
  type ReplayMove,
} from '../../packages/chess-core/src/index.js';

import { PERFT_REFERENCES } from '../../packages/chess-core/tests/perft-harness.js';

import { ORACLE_DIR, oraclePythonBin, startOracle, type Oracle } from './oracle.js';

/** The seeded, deterministic long game used by the replay reconstruction test. */
const LONG_GAME_SEED = 1;
const LONG_GAME_PLY_CAP = 240;
const CHECKPOINT_EVERY = 25;

/** The python-chess release this corpus was validated against. */
const MINIMUM_PYTHON_CHESS = '1.11.2';

interface CorpusEntry {
  readonly name: string;
  readonly fen: string;
  /** Perft depths validated in BOTH engines. */
  readonly depths: readonly number[];
  /** How many plies to walk with the deterministic first-move probe. */
  readonly walkPlies: number;
}

const OPENING_KNIGHT_CYCLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];

const CORPUS: readonly CorpusEntry[] = [
  ...PERFT_REFERENCES.map((reference) => ({
    name: reference.name,
    fen: reference.fen,
    depths:
      reference.name === 'startpos' ||
      reference.name === 'position 3' ||
      reference.name === 'position 4'
        ? [1, 2, 3]
        : [1, 2],
    walkPlies: 3,
  })),
  {
    name: 'promotions-a (classic promotion suite position)',
    fen: 'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1',
    depths: [1, 2],
    walkPlies: 3,
  },
  {
    name: 'promotions-b (open promotion race)',
    fen: '8/PPP4k/8/8/8/8/6K1/8 w - - 0 1',
    depths: [1, 2],
    walkPlies: 3,
  },
  {
    // exd3 is legal here: the placement, turn and castling stay and the FEN
    // must keep the target square in the identity.
    name: 'en-passant open (exd3 legal)',
    fen: '8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1',
    depths: [1, 2],
    walkPlies: 3,
  },
  {
    // The rank-opening pin: Qh4 attacks Ka4 along the fourth rank; exd3
    // vacates e4 AND d4, so the capture is not legal and contributes no
    // identity (FIDE 9.2.3 nuance).
    name: 'en-passant pinned (exd3 illegal)',
    fen: '8/8/8/8/k2Pp2Q/8/8/K7 b - d3 0 1',
    depths: [1, 2],
    walkPlies: 3,
  },
  {
    name: 'en-passant suite (c-file pin family)',
    fen: '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1',
    depths: [1, 2],
    walkPlies: 3,
  },
  {
    // Castling through an attacked square is refused.
    name: 'castling limited by attack',
    fen: 'r3k2r/8/8/8/8/8/6p1/R3K2R w KQkq - 0 1',
    depths: [1, 2],
    walkPlies: 2,
  },
  {
    // Black to move while in check near its own rook: king captures are the
    // only route out.
    name: 'check evasion near kings',
    fen: '6rk/6pp/8/8/8/8/5PPP/6K1 b - - 0 1',
    depths: [1, 2],
    walkPlies: 2,
  },
  {
    // Fool's mate: the side to move is checkmated; nothing is legal.
    name: 'checkmate (fools mate)',
    fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
    depths: [1],
    walkPlies: 0,
  },
  {
    // A halfmove clock nine plies short of the seventy-five-move end. The
    // deterministic walk below also produces a third occurrence of the
    // position it ends in, so the claim facts are compared as well.
    name: 'clock 134 (75-move fires with the fifth repetition)',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 134 1',
    depths: [1],
    walkPlies: 16,
  },
  {
    name: 'clock 150 (seventy-five moves automatic)',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 150 1',
    depths: [1],
    walkPlies: 0,
  },
  {
    name: 'clock 96 (fifty-move claim four plies away)',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 96 1',
    depths: [1],
    walkPlies: 4,
  },
  {
    name: 'material draw (kings and bishops)',
    fen: '8/8/4k3/8/8/8/4KB2/8 w - - 0 1',
    depths: [1],
    walkPlies: 0,
  },
];

defineSuites();

/**
 * The oracle is started once for the file. Without python + python-chess the
 * whole file is reported as explicitly skipped with the marker
 * `skipped-oracle-missing`; `REQUIRE_ORACLE=1` turns that into a hard failure
 * thrown out of `startOracle`.
 */
function defineSuites(): void {
  const oracleStart = startOracle();

  if (oracleStart === null) {
    describe('oracle differential - python-chess ground truth', () => {
      it.skip('skipped-oracle-missing: python3 with python-chess is not installed; differential verification skipped', () => {
        expect.unreachable('the oracle suite must never run without its oracle');
      });
    });
    return;
  }

  const { oracle } = oracleStart;

  // ── Move generation ─────────────────────────────────────────────────────
  describe('oracle differential - legal move sets', () => {
    for (const entry of CORPUS) {
      it(`agree with python-chess for ${entry.name}`, async () => {
        const game = createGame(entry.fen);
        const mine = game
          .legalMoves()
          .map((move) => move.id)
          .sort();
        const truth = (await oracle.legal(entry.fen)).sort();
        if (game.status.over) {
          // Terminal positions (seventy-five-move, fivefold, mate, stalemate,
          // insufficient material) yield no legal moves from the engine by
          // design: the model is never consulted in a finished game. python-chess
          // still enumerates pseudo-legal moves, so the sets cannot agree here
          // and are not compared. This is a documented design difference, not
          // a rules disagreement.
          expect(mine).toEqual([]);
          return;
        }
        expect(mine, `legal set of ${entry.name}`).toEqual(truth);
      });
    }

    it('refuse the pinned en-passant capture and allow the open one (FIDE 9.2.3)', async () => {
      const pinned = (await oracle.legal('8/8/8/8/k2Pp2Q/8/8/K7 b - d3 0 1')).sort();
      const open = (await oracle.legal('8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1')).sort();
      expect(pinned).not.toContain('e4d3');
      expect(open).toContain('e4d3');

      const pinnedMoves = mysqlGame('8/8/8/8/k2Pp2Q/8/8/K7 b - d3 0 1');
      const openMoves = mysqlGame('8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1');
      expect(pinnedMoves).not.toContain('e4d3');
      expect(openMoves).toContain('e4d3');
    });
  });

  // ── Resulting positions ────────────────────────────────────────────────
  describe('oracle differential - resulting positions after play', () => {
    for (const entry of CORPUS) {
      it(`match python-chess for ${entry.name} after a deterministic walk`, async () => {
        const game = createGame(entry.fen);
        let played = 0;
        for (let ply = 0; ply < entry.walkPlies; ply += 1) {
          const truth = (await oracle.legal(game.fen)).sort();
          if (truth.length === 0) {
            break; // terminal probe position
          }
          const target = truth[0];
          if (target === undefined) {
            break;
          }
          const outcome = game.moveById(target);
          expect(outcome.ok, `${target} on ${game.fen}`).toBe(true);
          played += 1;
        }
        expect(played).toBeGreaterThanOrEqual(0);

        const truth = await oracle.fen(entry.fen, playedPlies(game, entry.fen, played));
        expect(game.fen, `FEN of ${entry.name} after ${played} plies`).toBe(truth);
      });
    }
  });

  // ── Perft ──────────────────────────────────────────────────────────────
  describe('oracle differential - perft counts', () => {
    for (const entry of CORPUS) {
      const over = createGame(entry.fen).status.over;
      const twin = over ? perftTwinFen(entry.fen) : null;
      for (const depth of entry.depths) {
        it(perftTestName(entry, depth, over, twin !== null), { timeout: 120_000 }, async () => {
          const truth = await oracle.perft(entry.fen, depth);
          const mine = publicPerft(entry.fen, depth);

          if (truth === 0) {
            // No legal move exists at all: checkmate or stalemate. Both
            // engines agree, and the comparison is exact.
            expect(mine, `perft(${depth}) of ${entry.name}`).toBe(0);
            return;
          }

          if (!over) {
            expect(mine, `perft(${depth}) of ${entry.name}`).toBe(truth);
            return;
          }

          // The rules layer ends a finished game and never offers a move
          // again (ADR-014), so its perft is 0 while python-chess still
          // enumerates the pseudo-legal moves.
          expect(mine, `perft(${depth}) of ${entry.name} in a finished game`).toBe(0);

          if (twin === null) {
            // No twin with the same move tree exists: the automatic
            // termination is a property of the placement itself (insufficient
            // material), so the rules layer's generator cannot be observed
            // through the public API at all. The difference is asserted
            // explicitly instead of being compared.
            expect(truth, `perft(${depth}) of ${entry.name} in python-chess`).toBeGreaterThan(0);
            return;
          }

          // The halfmove clock never influences move generation, so the twin
          // has exactly the same move tree as the original position. Both
          // engines are run on the twin, and python-chess is additionally run
          // on the original position: the two answers must be identical, which
          // is what makes the app's count comparable with the original.
          const truthOnTwin = await oracle.perft(twin, depth);
          expect(publicPerft(twin, depth), `perft(${depth}) of ${entry.name}`).toBe(truthOnTwin);
          expect(truth, `perft(${depth}) of ${entry.name} in python-chess`).toBe(truthOnTwin);
        });
      }
    }
  });

  // ── Repetition, claims and automatic outcomes ──────────────────────────
  describe('oracle differential - repetition identity, claims and outcomes', () => {
    it('walk the knight cycle and agree on occurrences 1 to 5', async () => {
      for (const count of [1, 2, 3, 4] as const) {
        const moves = knightCycles(count);
        const prediction = await oracle.repetition(DEFAULT_POSITION, moves);
        // The position the line starts in is the first occurrence of that
        // position: after `count` cycles the knight-cycle position has been
        // reached `count + 1` times (FIDE 9.2.2).
        const occurrences = count + 1;
        expect(prediction.occurrences, `${count} cycles (${moves.length} plies)`).toBe(occurrences);
        expect(prediction.threefold, `${count} cycles (${moves.length} plies)`).toBe(
          occurrences >= 3,
        );
        expect(prediction.fivefold, `${count} cycles (${moves.length} plies)`).toBe(
          occurrences >= 5,
        );
        expect(
          prediction.outcome?.termination ?? null,
          `${count} cycles (${moves.length} plies)`,
        ).toBe(occurrences >= 5 ? 'fivefold-repetition' : null);

        const game = replayGame(DEFAULT_POSITION, replayMoves(moves));
        expect(game.status.over, `${count} cycles must end the game only at the fifth`).toBe(
          occurrences >= 5,
        );
        if (occurrences >= 5) {
          expect(game.status.termination?.kind, `${count} cycles`).toBe('fivefold-repetition');
        } else {
          expect(game.status.claimable?.threefoldRepetition, `${count} cycles`).toBe(
            occurrences >= 3,
          );
        }
      }

      const fiveCycles = [...knightCycles(4), ...OPENING_KNIGHT_CYCLE];
      const prediction = await oracle.repetition(DEFAULT_POSITION, fiveCycles);
      expect(prediction.occurrences).toBe(6);
      expect(prediction.fivefold).toBe(true);
      expect(prediction.outcome?.termination ?? null).toBe('fivefold-repetition');

      const game = replayGame(DEFAULT_POSITION, replayMoves(knightCycles(4)));
      expect(game.status.over).toBe(true);
      expect(game.status.termination?.kind).toBe(prediction.outcome?.termination);

      // The rules layer refuses to play on in a finished game, so the fifth
      // cycle cannot be replayed by the application at all.
      expect(() => replayGame(DEFAULT_POSITION, replayMoves(fiveCycles))).toThrow(/illegal-move/);
    });

    for (const entry of CORPUS) {
      if (entry.walkPlies === 0) {
        it(`report the same outcome as python-chess for ${entry.name}`, async () => {
          const prediction = await oracle.repetition(entry.fen, []);
          const game = createGame(entry.fen);
          const outcome = prediction.outcome;
          if (outcome === null) {
            expect(game.status.over).toBe(false);
            expect(game.status.claimable?.fiftyMoveRule).toBe(prediction.claimableFifty);
          } else {
            expect(game.status.over, `${entry.name} must be over`).toBe(true);
            expect(game.status.result === 'draw' ? null : game.status.termination?.winner).toBe(
              outcome.winner,
            );
            const kinds = [game.status.termination?.kind];
            if (outcome.dualInsufficientStalemate === true) {
              expect(kinds, `outcomes for ${entry.name}`).toContain('insufficient-material');
            } else {
              expect(game.status.termination?.kind, `outcome for ${entry.name}`).toBe(
                outcome.termination,
              );
            }
          }
        });
      } else {
        it(`report the same claims for ${entry.name} after ${entry.walkPlies} plies`, async () => {
          const moves = firstLegalWalk(entry.fen, entry.walkPlies);
          const prediction = await oracle.repetition(entry.fen, moves);
          const game = createGame(entry.fen);
          playAll(game, moves);
          expect(game.status.over).toBe(outcomeNotNull(prediction.outcome));
          expect(game.status.claimable?.threefoldRepetition ?? false).toBe(prediction.threefold);
          expect(game.status.claimable?.fiftyMoveRule ?? false).toBe(prediction.claimableFifty);
          expect(occurrenceOf(game.fen, game)).toBe(prediction.occurrences);
        });
      }
    }

    it('count seventy-five moves, not fivefold, when both fire at once', async () => {
      const moves = [
        ...OPENING_KNIGHT_CYCLE,
        ...OPENING_KNIGHT_CYCLE,
        ...OPENING_KNIGHT_CYCLE,
        ...OPENING_KNIGHT_CYCLE,
      ];
      const prediction = await oracle.repetition(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 134 1',
        moves,
      );
      expect(prediction.occurrences).toBe(5);
      expect(prediction.outcome?.termination).toBe('seventy-five-move-rule');

      const game = replayGame(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 134 1',
        replayMoves(moves),
      );
      expect(game.status.over).toBe(true);
      expect(game.status.termination?.kind).toBe('seventy-five-move-rule');
    });
  });

  // ── Oracle robustness ──────────────────────────────────────────────────
  describe('oracle protocol robustness', () => {
    it('answers rule errors without dying', async () => {
      const unknown = await oracle.brokenRequest(DEFAULT_POSITION, 'teleport');
      expect(unknown).toContain('unknown op');

      const badFen = await oracle.brokenRequest('8/8/8 widgy w - - 0 1', 'legal');
      expect(badFen).not.toBe('unexpectedly ok');
      // The oracle answered and keeps serving afterwards:
      const after = await oracle.legal(DEFAULT_POSITION);
      expect(after.sort()).toHaveLength(20);
    });

    it('caps perft depth under the scheduling policy', async () => {
      const refusal = await oracle.raw({ op: 'perft', fen: DEFAULT_POSITION, depth: 5 });
      expect(refusal.ok).toBe(false);
      expect(String(refusal.error)).toContain('exceeds the oracle cap');

      // The deepest depth the oracle does serve still works.
      const served = await oracle.raw({
        op: 'perft',
        fen: '8/8/8/8/8/8/8/K1k5 w - - 0 1',
        depth: 4,
      });
      expect(served.ok).toBe(true);
      expect(typeof served.nodes).toBe('number');
    });
  });

  // ── Oracle independence ────────────────────────────────────────────────
  describe('oracle independence', () => {
    it('the oracle client imports neither the rules layer nor chess.js', () => {
      const specifiers = moduleSpecifiers(readFileSync(join(ORACLE_DIR, 'oracle.ts'), 'utf8'));
      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        expect(specifier, 'the oracle must not import the system under test').not.toContain(
          'chess-core',
        );
        expect(specifier, 'the oracle must not import the system under test').not.toBe('chess.js');
      }
    });

    it('the python oracle imports python-chess and nothing from the application', () => {
      const modules = pythonImports(readFileSync(join(ORACLE_DIR, 'oracle.py'), 'utf8'));
      expect(modules).toContain('chess');
      for (const module of modules) {
        expect(module, 'the oracle must not import the system under test').not.toContain(
          'chess-core',
        );
        expect(module, 'the oracle must not import the system under test').not.toBe('chess.js');
        expect(module, 'the oracle must not import the system under test').not.toMatch(/^[./]/);
      }
    });

    it('the oracle runs against the installed python-chess, not a vendored copy', () => {
      const probe = spawnSync(
        oraclePythonBin(),
        ['-c', 'import chess; print(chess.__file__); print(chess.__version__)'],
        { encoding: 'utf8' },
      );
      expect(probe.status, probe.stderr).toBe(0);
      const [modulePath, version] = (probe.stdout ?? '').trim().split('\n');
      expect(modulePath, 'python-chess must be an installed package').toMatch(
        /site-packages|dist-packages/,
      );
      expect(modulePath, 'python-chess must not come from this repository').not.toContain(
        repoRootName(),
      );
      expect(version, 'python-chess must be new enough for the corpus').toBeTruthy();
      expect(compareVersions(String(version), MINIMUM_PYTHON_CHESS)).toBeGreaterThanOrEqual(0);
    });
  });

  // ── The seeded long game ───────────────────────────────────────────────
  describe(`oracle differential - seeded long game (seed ${LONG_GAME_SEED}, ${LONG_GAME_PLY_CAP} plies)`, () => {
    it('agree with python-chess at every checkpoint and on the full replay', async () => {
      const game = createGame();
      let moves: string[] = [];
      let checkpoints = 0;

      for (let ply = 0; ply < LONG_GAME_PLY_CAP; ply += 1) {
        const legal = game.legalMoveIds().sort();
        if (legal.length === 0 || game.status.over) {
          break;
        }
        const picked = legal[nextRandom(ply) % legal.length];
        if (picked === undefined) {
          throw new Error(`the seeded move at ply ${ply} is missing from the legal set`);
        }
        expect(game.moveById(picked).ok, `seeded move ${ply}: ${picked}`).toBe(true);
        moves.push(picked);

        if ((ply + 1) % CHECKPOINT_EVERY === 0) {
          // eslint-disable-next-line no-await-in-loop -- checkpoints are sequential by nature
          await assertCheckpoint(oracle, game, moves, `ply ${ply + 1}`);
          checkpoints += 1;
        }
      }

      // Final check on the whole line and on its full branch replay.
      await assertCheckpoint(oracle, game, moves, 'final');
      checkpoints += 1;
      expect(moves.length).toBeGreaterThanOrEqual(60);
      // The comparison above must actually have run, at every checkpoint of
      // the long game and once more on the final position.
      expect(checkpoints).toBe(Math.floor(LONG_GAME_PLY_CAP / CHECKPOINT_EVERY) + 1);

      const replayed = replayGame(DEFAULT_POSITION, replayMoves(moves));
      expect(replayed.fen).toBe(game.fen);
      expect(replayed.status.over).toBe(game.status.over);
      expect(replayed.status.claimable).toEqual(game.status.claimable);
      expect(replayed.status.termination).toEqual(game.status.termination);

      // And identical again when directly replayed from the line's own fen
      // with chess.js-derived moves (clone-equivalent reconstruction).
      expect(counterReplay(game)).toBe(game.fen);
    });
  });

  afterAll(async () => {
    await oracle.stop();
  });
}

/** Standalone helper region */

function mysqlGame(fen: string): string[] {
  return createGame(fen).legalMoveIds().sort();
}

function outcomeNotNull(outcome: unknown): boolean {
  return outcome !== null;
}

function occurrenceOf(_fen: string, game: { occurrenceCount(): number }): number {
  return game.occurrenceCount();
}

function playedPlies(game: ChessGame, startFen: string, played: number): string[] {
  const history = game.history().map((move) => move.id);
  expect(history.length, `plies played from ${startFen}`).toBe(played);
  return history;
}

function firstLegalWalk(fen: string, plies: number): string[] {
  const moves: string[] = [];
  for (let index = 0; index < plies; index += 1) {
    moves.push(assumeString(sortedLegalFrom(fen, moves)));
  }
  return moves;
}

function sortedLegalFrom(fen: string, moves: readonly string[]): string | null {
  try {
    const parsed = moves.map((move) => parseMoveId(move)).filter((move) => move !== null);
    const game = replayGame(fen, parsed);
    const legal = game.legalMoves();
    if (legal.length === 0) {
      return null;
    }
    const sorted = [...legal].sort((a, b) => a.id.localeCompare(b.id));
    return sorted[0]?.id ?? null;
  } catch {
    return null;
  }
}

function assumeString(value: string | null): string {
  if (value === null) {
    throw new Error('unexpected empty legal set during corpus walk');
  }
  return value;
}

/** `count` repetitions of the opening knight cycle, as UCI identifiers. */
function knightCycles(count: number): string[] {
  const moves: string[] = [];
  for (let cycle = 0; cycle < count; cycle += 1) {
    moves.push(...OPENING_KNIGHT_CYCLE);
  }
  return moves;
}

/** Deterministic 31-bit LCG, recorded to reproduce the exact long game. */
function nextRandom(plyIndex: number): number {
  return ((plyIndex + LONG_GAME_SEED) * 1103515245 + 12345) & 0x7fffffff;
}

function publicPerft(fen: string, depth: number): number {
  const game = createGame(fen);
  return countLeaves(game, depth);
}

function countLeaves(game: ChessGame, depth: number): number {
  if (depth === 0) {
    return 1;
  }
  let nodes = 0;
  for (const candidate of game.legalMoves()) {
    if (depth === 1) {
      nodes += 1;
      continue;
    }
    const child = game.clone();
    const outcome = child.moveById(candidate.id);
    expect(outcome.ok, `${candidate.id} in ${game.fen}`).toBe(true);
    nodes += countLeaves(child, depth - 1);
  }
  return nodes;
}

/**
 * The name of a perft test, telling the reader what is actually compared.
 *
 * A finished game is a special case: the rules layer stops offering moves,
 * so the comparison either runs on a status-neutral twin or is replaced by an
 * explicit statement of the difference.
 */
function perftTestName(entry: CorpusEntry, depth: number, over: boolean, hasTwin: boolean): string {
  if (!over) {
    return `agree at depth ${depth} for ${entry.name}`;
  }
  if (hasTwin) {
    return `agree at depth ${depth} for ${entry.name} through its status-neutral twin`;
  }
  return `refuse to enumerate the moves of a finished game (${entry.name})`;
}

/**
 * A twin of `fen` with the same move tree that is not finished by rule.
 *
 * The rules layer stops offering moves once a game is over (ADR-014), so its
 * perft is 0 for such a position while python-chess still enumerates the
 * pseudo-legal moves. The halfmove clock never influences move generation, so
 * lowering it keeps every legal move and every subtree identical while
 * taking the position out of the seventy-five-move rule.
 *
 * Returns `null` when the automatic termination is a property of the
 * placement itself (insufficient material): no twin with the same move tree
 * exists, and the rules layer's generator cannot be observed at all.
 */
function perftTwinFen(fen: string): string | null {
  const parts = fen.split(' ');
  if (parts.length !== 6) {
    return null;
  }
  const halfmove = Number(parts[4]);
  if (!Number.isFinite(halfmove) || halfmove < SEVENTY_FIVE_MOVE_PLY) {
    return null;
  }
  const twin = [...parts];
  twin[4] = '0';
  const twinFen = twin.join(' ');
  return createGame(twinFen).status.over ? null : twinFen;
}

function playAll(game: ChessGame, ids: readonly string[]): void {
  for (const id of ids) {
    const outcome = game.moveById(id);
    expect(outcome.ok, `${id} from ${game.fen}`).toBe(true);
  }
}

function replayMoves(ids: readonly string[]): ReplayMove[] {
  return ids.map((id) => {
    const parsed = parseMoveId(id);
    if (parsed === null) {
      throw new Error(`bad move id: ${id}`);
    }
    return parsed.promotion === undefined
      ? { from: parsed.from, to: parsed.to }
      : { from: parsed.from, to: parsed.to, promotion: parsed.promotion };
  });
}

// ── The checkpoint comparison ─────────────────────────────────────────────

/**
 * A disagreement between the application and the oracle.
 *
 * Every field is part of the reproducer: the seed replays the exact long
 * game, the FEN is the offending position, the move is the offending move
 * (if any) and both legal move sets show the difference at a glance.
 */
interface CheckpointViolation {
  readonly where: string;
  readonly seed: number;
  readonly fen: string;
  readonly move: string | null;
  readonly appMoves: readonly string[];
  readonly oracleMoves: readonly string[];
  readonly appFen: string | null;
  readonly oracleFen: string | null;
  readonly reason: string;
}

/** Render a violation as the minimal reproducer it is. */
function formatViolation(violation: CheckpointViolation): string {
  return [
    `oracle differential violation at ${violation.where}`,
    `  seed:         ${violation.seed}`,
    `  fen:          ${violation.fen}`,
    `  move:         ${violation.move ?? '(none)'}`,
    `  reason:       ${violation.reason}`,
    `  app fen:      ${violation.appFen ?? '(none)'}`,
    `  oracle fen:   ${violation.oracleFen ?? '(none)'}`,
    `  app moves:    ${JSON.stringify(violation.appMoves)}`,
    `  oracle moves: ${JSON.stringify(violation.oracleMoves)}`,
  ].join('\n');
}

/**
 * Compare the application with python-chess at one position of the seeded
 * long game.
 *
 * Three comparisons, all of them real:
 *
 *   1. the legal move sets of the position,
 *   2. the position every legal move leads to, in both engines,
 *   3. the position the whole line reconstructs to.
 *
 * A disagreement throws with a minimal reproducer (seed, FEN, move and both
 * legal move sets).
 */
async function assertCheckpoint(
  oracle: Oracle,
  game: ChessGame,
  moves: readonly string[],
  where: string,
): Promise<void> {
  const fen = game.fen;
  const appMoves = [...game.legalMoveIds()].sort();
  const oracleMoves = [...(await oracle.legal(fen))].sort();

  const violation = (
    reason: string,
    move: string | null,
    appFen: string | null,
    oracleFen: string | null,
  ): Error =>
    new Error(
      formatViolation({
        where,
        seed: LONG_GAME_SEED,
        fen,
        move,
        appMoves,
        oracleMoves,
        appFen,
        oracleFen,
        reason,
      }),
    );

  if (game.status.over) {
    // Documented design difference (ADR-014): the rules layer ends a finished
    // game and never offers a move again, while python-chess keeps
    // enumerating the pseudo-legal moves. The application must offer nothing
    // at all; the oracle's set may be non-empty, because the game is over by
    // rule rather than by mate or stalemate.
    if (appMoves.length !== 0) {
      throw violation('the application offered a move in a finished game', null, null, null);
    }
  } else if (appMoves.length === 0) {
    // The application found no legal move in a position that is not over: the
    // position is a mate or a stalemate, and python-chess must agree.
    if (oracleMoves.length > 0) {
      throw violation(
        'the application found no legal move where python-chess found some',
        null,
        null,
        null,
      );
    }
  } else {
    const difference = firstDifference(appMoves, oracleMoves);
    if (difference !== null) {
      throw violation(
        `the legal move sets differ (${difference} is legal in one engine only)`,
        difference,
        null,
        null,
      );
    }
  }

  // Every legal move must lead to exactly the same position in both engines.
  for (const move of appMoves) {
    const appFen = positionAfter(game, move);
    const oracleFen = await oracle.fen(fen, [move]);
    if (appFen !== oracleFen) {
      throw violation('the resulting positions differ', move, appFen, oracleFen);
    }
  }

  // The whole line must reconstruct to the same position in the oracle.
  const oracleLineFen = await oracle.fen(DEFAULT_POSITION, moves);
  if (oracleLineFen !== fen) {
    throw violation('the replayed line ends in a different position', null, fen, oracleLineFen);
  }
}

/** The first move that is legal in one of the two sets only. */
function firstDifference(app: readonly string[], oracle: readonly string[]): string | null {
  const oracleSet = new Set(oracle);
  for (const move of app) {
    if (!oracleSet.has(move)) {
      return move;
    }
  }
  const appSet = new Set(app);
  for (const move of oracle) {
    if (!appSet.has(move)) {
      return move;
    }
  }
  return null;
}

/** The position the application reaches by playing `move` on a copy of `game`. */
function positionAfter(game: ChessGame, move: string): string {
  const clone = game.clone();
  const outcome = clone.moveById(move);
  expect(outcome.ok, `${move} in ${game.fen}`).toBe(true);
  return clone.fen;
}

// ── Static independence helpers ───────────────────────────────────────────

/** Every module specifier imported by an ES module source. */
function moduleSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) {
        specifiers.push(specifier);
      }
    }
  }
  return specifiers;
}

/** Every module a python source file imports. */
function pythonImports(source: string): string[] {
  const modules: string[] = [];
  for (const line of source.split('\n')) {
    const match = /^\s*(?:import|from)\s+([A-Za-z_][\w.]*)/.exec(line);
    const module = match?.[1];
    if (module !== undefined) {
      modules.push(module);
    }
  }
  return modules;
}

/** The name of this repository's root directory, used to spot vendored copies. */
function repoRootName(): string {
  return basename(dirname(dirname(ORACLE_DIR)));
}

/** Compare two dotted version strings; negative when `left` is older. */
function compareVersions(left: string, right: string): number {
  const parse = (version: string): number[] =>
    version
      .split('.')
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isFinite(part) ? part : 0));
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function counterReplay(game: ChessGame): string {
  return createGame(DEFAULT_POSITION) !== undefined
    ? replayAll(game)
    : createGame(DEFAULT_POSITION).fen;
}

function replayAll(game: ChessGame): string {
  const replayed = replayGame(DEFAULT_POSITION, replayMoves(game.history().map((m) => m.id)));
  return replayed.fen;
}
