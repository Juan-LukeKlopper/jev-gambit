/**
 * The engine, as the benchmark uses it.
 *
 * `chess.js` is a dependency of `packages/chess-core`, not of the root
 * package, so it is resolved *from that package* rather than from here. The
 * benchmark needs the engine directly for two things the rules layer does
 * not expose: the engine's own history (`occurrenceCount` walks it) and the
 * engine's move generator (the corpus builder looks one move ahead).
 *
 * The engine's *type* is derived from the rules layer's own public API rather
 * than declared here, so that the benchmark and the server cannot disagree
 * about what "the engine" is: `Parameters<typeof occurrenceCount>[0]` is the
 * very type the server passes to `occurrenceCount()`.
 */

import { createRequire } from 'node:module';

import type { occurrenceCount } from '../../../packages/chess-core/src/index.js';

/**
 * The engine, as the rules layer types it.
 *
 * This is `chess.js`'s `Chess` class, reached through the one function in the
 * rules layer that accepts one.
 */
export type ChessEngine = Parameters<typeof occurrenceCount>[0];

/** The engine's constructor. */
export type ChessConstructor = new (fen?: string) => ChessEngine;

interface EngineModule {
  readonly Chess: ChessConstructor;
}

const engineModule = createRequire(
  new URL('../../../packages/chess-core/package.json', import.meta.url),
)('chess.js') as EngineModule;

/** The engine's constructor. */
export const Chess = engineModule.Chess;
