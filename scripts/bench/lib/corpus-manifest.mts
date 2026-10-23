/**
 * The corpus manifest: the corpus as plain data.
 *
 * The manifest is the *serialisable* form of the corpus. It is written into
 * the run directory as `corpus.json`, so that a reader of the report can
 * check every position and every line without running the builder, and so
 * that two runs can be compared against exactly the same inputs.
 *
 * This module deliberately has **no imports**: it is read by the runner, which
 * runs on plain Node and cannot resolve the repository's TypeScript sources.
 */

/** A position in the corpus, as it appears in the report. */
export interface CorpusPositionManifest {
  /** The stable identifier. */
  readonly id: string;
  /** A human-readable name. */
  readonly title: string;
  /** Where the position comes from and how it was built. */
  readonly provenance: string;
  /** What the position is here to exercise. */
  readonly exercises: string;
  /** The position itself. */
  readonly fen: string;
  /** The number of legal moves the engine offers in this position. */
  readonly legalMoveCount: number;
  /** The pieces still on the board. */
  readonly pieceCount: number;
}

/** A generated line of play, as it appears in the report. */
export interface CorpusLineManifest {
  /** The stable identifier. */
  readonly id: string;
  /** A human-readable name. */
  readonly title: string;
  /** Where the line comes from and how it was built. */
  readonly provenance: string;
  /** What the line is here to exercise. */
  readonly exercises: string;
  /** The position the line starts from. */
  readonly startFen: string;
  /** The position after the last move. */
  readonly finalFen: string;
  /** The number of plies the line holds. */
  readonly plies: number;
  /** The seed the builder started from. */
  readonly seed: number;
  /** How many seeds were tried before one produced a legal line. */
  readonly attempts: number;
  /** The halfmove clock at the end of the line. */
  readonly halfmoveClock: number;
  /** How many captures the line contains. */
  readonly captures: number;
  /** The largest number of times any position occurs in the line. */
  readonly maxOccurrences: number;
  /** Whether the game is still in progress at the end of the line. */
  readonly inProgress: boolean;
  /** The line in SAN, oldest first. */
  readonly san: readonly string[];
}

/** A stored game state, as it appears in the report. */
export interface CorpusStateManifest {
  /** The stable identifier. */
  readonly id: string;
  /** A human-readable name. */
  readonly title: string;
  /** Where the state comes from and how it was built. */
  readonly provenance: string;
  /** What the state is here to exercise. */
  readonly exercises: string;
  /** The corpus line the state's branch holds. */
  readonly lineId: string;
  /** How many plies the state's branch holds. */
  readonly plies: number;
  /** How many decision records the state holds. */
  readonly decisionRecords: number;
  /** How many idempotency records the state holds. */
  readonly idempotencyRecords: number;
  /** How many branches the state holds. */
  readonly branches: number;
}

/** The whole corpus, as plain data. */
export interface CorpusManifest {
  /** The positions. */
  readonly positions: readonly CorpusPositionManifest[];
  /** The generated lines. */
  readonly lines: readonly CorpusLineManifest[];
  /** The stored states. */
  readonly states: readonly CorpusStateManifest[];
  /** The SAN list the middlegame position is reached by. */
  readonly middlegameSan: readonly string[];
  /**
   * A digest of the corpus.
   *
   * Two runs with the same digest were given the same inputs; a different
   * digest means the corpus changed and the numbers are not comparable.
   */
  readonly digest: string;
}
