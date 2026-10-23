/**
 * The cost centres, as the code reads.
 *
 * This is a *finding*, not a measurement: it says where the time goes, by
 * file and by symbol, so that a later optimisation can be aimed at something
 * specific. Every entry names the measurements that support it, and says
 * plainly when a claim rests on reading the code rather than on a number.
 *
 * The measurements are named by their metric id, so a reader can look the
 * number up in the same report.
 */

/** One cost centre. */
export interface CostCentre {
  /** A stable identifier. */
  readonly id: string;
  /** What the cost is. */
  readonly title: string;
  /** Where it is, by file and by symbol. */
  readonly where: readonly string[];
  /** What the code does, and why it costs. */
  readonly mechanism: string;
  /** The measurements that show it. */
  readonly evidence: readonly string[];
  /** What an optimisation would have to attack. */
  readonly optimisation: string;
  /** How sure the finding is. */
  readonly confidence: 'measured' | 'read-from-code';
}

/** The cost centres this slice identified. */
export const COST_CENTRES: readonly CostCentre[] = [
  {
    id: 'replay-on-every-read',
    title: 'The whole line is replayed on every read of a game',
    where: [
      '`packages/chess-core/src/game.ts` — `replayGame()`',
      '`worker/src/game/engine.ts` — `buildGame()`',
      '`worker/src/game/handler.ts` — `handleState()`, `handleMove()`',
      '`worker/src/game/state.ts` — `BranchState.moves`',
    ],
    mechanism:
      'The Durable Object stores the *line*, not the position: a branch holds ' +
      'the moves it was played with. Every read therefore rebuilds the ' +
      'position from the start of the line, and the cost grows with the ' +
      'length of the line — up to `MAX_GAME_PLIES` (400). A state request ' +
      'for a long game pays the whole replay, and so does every turn.',
    evidence: [
      '`rules.replay.history-100` … `rules.replay.history-398`: the replay ' +
        'cost grows with the ply count.',
      '`api.state.read.40ply`: the end-to-end cost of a state request ' +
        'includes exactly one such replay.',
    ],
    optimisation:
      'Keep the reconstructed position beside the line in the Durable Object, ' +
      'keyed by the branch and the ply it was reconstructed at, and apply ' +
      'only the moves that have been played since. The comparison-and-swap ' +
      'the commit already performs (`sameLine()` in `handleMove`) is the ' +
      'natural place to decide whether the cached position is still valid.',
    confidence: 'measured',
  },
  {
    id: 'legal-moves-per-move',
    title: 'Replaying a line regenerates the legal moves of every position on the way',
    where: [
      '`packages/chess-core/src/game.ts` — `ChessGameImpl.move()`, ' +
        '`ChessGameImpl.legalMoveList()`',
      '`packages/chess-core/src/game.ts` — `ChessGameImpl.applyMove()`',
    ],
    mechanism:
      '`move()` validates the move by calling `legalMoves()`, which asks the ' +
      'engine for the whole candidate set (`chess.moves({verbose: true})`). ' +
      'The cache is keyed by the position hash and `applyMove()` clears it, ' +
      'so the engine generates the move list afresh for every ply of the ' +
      'line. A 400-ply replay is therefore 400 move generations, not one.',
    evidence: [
      '`rules.replay.history-398` is the cost of 400 such generations plus ' +
        'the bookkeeping around them.',
      '`rules.legal-moves.kiwipete` is the cost of one generation in the ' +
        'highest-mobility position of the corpus.',
    ],
    optimisation:
      'Validate a move with the engine\'s own `move()` — which generates the ' +
      'moves anyway, but only for the position being played — instead of ' +
      'materialising the whole candidate set, or keep the engine\'s ' +
      'candidate list and look the move up in it.',
    confidence: 'measured',
  },
  {
    id: 'status-generates-moves-three-times',
    title: 'The status computation asks the engine for the moves three times',
    where: [
      '`packages/chess-core/src/status.ts` — `computeStatus()`',
    ],
    mechanism:
      '`computeStatus()` calls `chess.isCheckmate()`, `chess.isStalemate()` ' +
      'and `chess.isInsufficientMaterial()`. The first two are each ' +
      '"is the side to move in check, and does it have a move?" — and each ' +
      'answer needs a full move generation. `isInsufficientMaterial()` does ' +
      'not generate moves, but it walks the board. The status is computed on ' +
      'every turn and on every state request.',
    evidence: [
      '`rules.status.middlegame`, `rules.status.stalemate` and ' +
        '`rules.status.checkmate-fools-mate`: the cost of one status ' +
        'computation in an ordinary, a terminal and a mating position.',
    ],
    optimisation:
      'One move generation answers both `isCheckmate()` and `isStalemate()`: ' +
      'the side to move has no legal move, and the position is checkmate ' +
      'exactly when it is in check.',
    confidence: 'measured',
  },
  {
    id: 'fen-rendered-repeatedly',
    title: 'The FEN is rendered again and again for the same position',
    where: [
      '`packages/chess-core/src/status.ts` — `computeStatus()`',
      '`packages/chess-core/src/game.ts` — `occurrenceCount()`, ' +
        '`ChessGameImpl.isAutomaticallyOver()`, `ChessGameImpl.applyMove()`',
      '`packages/chess-core/src/fen.ts` — `halfmoveClock()`',
    ],
    mechanism:
      '`chess.fen()` builds a string out of the position. `computeStatus()` ' +
      'calls it twice (once for the halfmove clock, once for the repetition ' +
      'lookup); `applyMove()` calls it once per move to record the position ' +
      'in the repetition ledger; `isAutomaticallyOver()` calls it twice more. ' +
      'A replay of a 400-ply line renders the FEN at least 400 times, and ' +
      'each rendering is thrown away immediately after a field is read out ' +
      'of it.',
    evidence: [
      '`rules.replay.history-398` includes 400 FEN renderings; ' +
        '`rules.status.middlegame` includes two.',
    ],
    optimisation:
      'Render the FEN once per position and pass it to the status ' +
      'computation and to the repetition ledger, instead of asking the ' +
      'engine for it again at each step.',
    confidence: 'measured',
  },
  {
    id: 'repetition-full-scan',
    title: 'The engine-facing repetition count walks the whole history',
    where: [
      '`packages/chess-core/src/repetition.ts` — `occurrenceCount()`',
    ],
    mechanism:
      '`occurrenceCount()` asks the engine for its whole verbose history — ' +
      'one move object allocated per ply — and compares the identity of ' +
      'every position with the current one. It is O(line length). The ' +
      'server\'s own path does *not* use it: `computeStatus()` reads the ' +
      '`RepetitionLedger` the game maintains, which is a map lookup. The ' +
      'full scan is the cost of the engine-facing API, and of anything that ' +
      'asks the engine rather than the game.',
    evidence: [
      '`rules.repetition.full-scan.history-100` … `history-398`: the cost ' +
        'grows with the length of the line.',
      '`rules.repetition.ledger-lookup.history-398`: the ledger lookup does ' +
        'not grow with the length of the line.',
    ],
    optimisation:
      'Nothing to optimise on the server path — it already uses the ledger. ' +
      'The full scan should be kept off the hot path, and its cost should ' +
      'not be attributed to the server.',
    confidence: 'measured',
  },
  {
    id: 'state-rewritten-whole',
    title: 'Every write rewrites the whole game state',
    where: [
      '`worker/src/game/store.ts` — `DurableObjectGameStore.update()`',
      '`worker/src/game/state.ts` — `GameState`',
    ],
    mechanism:
      'The state is one value under one key. A turn writes it twice — once ' +
      'to reserve the turn, once to commit it — and each write carries ' +
      'every branch\'s moves, every decision record and every idempotency ' +
      'record. The write cost therefore grows with the size of the whole ' +
      'game, not with the size of the change.',
    evidence: [
      '`store.durable.write`: a write of a 400-ply branch with twelve ' +
        'decision records and twenty idempotency records, against real ' +
        'Durable Object storage.',
      '`store.memory.update`: the same write without the platform.',
    ],
    optimisation:
      'Store each branch under its own key, so that a turn writes the branch ' +
      'it changed and not the whole game. The idempotency and decision ' +
      'records would follow their own keys.',
    confidence: 'measured',
  },
  {
    id: 'retention-on-every-write',
    title: 'The retention policy is re-run on every write',
    where: [
      '`worker/src/game/limits.ts` — `pruneIdempotency()`, `pruneDecisions()`',
      '`worker/src/game/handler.ts` — `handleMove()` (the commit transaction)',
    ],
    mechanism:
      'The commit transaction calls `pruneIdempotency()`, which filters every ' +
      'idempotency record, sorts the completed ones by age and rebuilds the ' +
      'map, and `pruneDecisions()`, which returns the decision map ' +
      'unchanged while it is under `MAX_DECISION_RECORDS` (256) and only ' +
      'sorts and compacts when it is over. Both run on every committed turn, ' +
      'even when nothing needs to be evicted — and `pruneIdempotency()` does ' +
      'its filtering and sorting work every single time.',
    evidence: [
      '`store.retention.prune`: the cost of both together on an ordinary ' +
        'game state.',
      '`store.retention.prune.over-cap`: the cost when the policy has to ' +
        'evict and compact, which is the worst case rather than the ' +
        'ordinary one.',
    ],
    optimisation:
      'Keep a counter of the records that are over the limit and only sort ' +
      'when the counter says there is something to do; or prune on a ' +
      'schedule rather than on every write.',
    confidence: 'measured',
  },
  {
    id: 'decision-records-copy-the-line',
    title: 'Every decision record keeps its own copy of the line',
    where: [
      '`worker/src/game/state.ts` — `DecisionRecord.movesBefore`',
      '`worker/src/game/handler.ts` — `handleMove()` (the commit transaction)',
      '`worker/src/game/limits.ts` — `pruneDecisions()`, `compactDecision()`',
    ],
    mechanism:
      'A decision record stores the line as it stood immediately before the ' +
      'model\'s move, so that "what else could you have played?" can be ' +
      'answered without another provider call. That copy is a *second* copy ' +
      'of the branch\'s moves, and it is kept until the record is compacted ' +
      '— which only happens once the game holds more than ' +
      '`MAX_DECISION_RECORDS` (256) decisions. A long game therefore stores ' +
      'its line many times over, and the state the Durable Object writes ' +
      'grows with the number of decisions as well as with the line length.',
    evidence: [
      '`store.memory.update` and `store.durable.write`: the cost of writing ' +
        'a state that holds a 398-ply branch, twelve decision records and ' +
        'twenty idempotency records.',
      '`store.retention.prune`: what the policy does to those records on ' +
        'every write.',
    ],
    optimisation:
      'Store the decisions\' line as a reference (the ply and the branch) ' +
      'rather than as a copy, and rebuild it from the branch when it is ' +
      'needed; or compact a decision as soon as it is no longer forkable.',
    confidence: 'measured',
  },
  {
    id: 'response-carries-the-line',
    title: 'Every response carries the whole line and the whole candidate set',
    where: [
      '`worker/src/game/handler.ts` — `handleState()`, `handleMove()`',
      '`packages/contracts/src/api.ts` — `gameStateResponseSchema`, ' +
        '`moveResponseSchema`',
    ],
    mechanism:
      'The state response contains the full history and the full legal-move ' +
      'list. The browser already holds the history it has seen, so most of ' +
      'the bytes are re-sent on every request — and the same body is what ' +
      'the Durable Object stores in its idempotency record.',
    evidence: [
      '`rules.history.response-bytes.398ply`: the size of the response for a ' +
        '398-ply game.',
      '`rules.history.response-serialise.398ply`: the cost of building and ' +
        'serialising it.',
    ],
    optimisation:
      'Let the client say which ply it already has and answer with the ' +
      'difference; or make the state response a delta. The contract would ' +
      'have to change, so this is a contract question, not only a code one.',
    confidence: 'measured',
  },
  {
    id: 'idempotent-replay-reserialises',
    title: 'The idempotent replay path parses and re-serialises the stored body',
    where: [
      '`worker/src/game/handler.ts` — `reissueWithCurrentToken()`',
    ],
    mechanism:
      'A repeated request is answered from the stored response body, but ' +
      'the body carries a session token that has been superseded. The body ' +
      'is therefore parsed as JSON, the token is replaced and the body is ' +
      'serialised again — on a body that can be hundreds of kilobytes.',
    evidence: [
      '`rules.history.response-serialise.398ply` gives the cost of ' +
        'serialising such a body; the replay path adds a parse on top.',
    ],
    optimisation:
      'Store the response as a structure rather than as a string, so that ' +
      'only the token has to be replaced; or store the body with a ' +
      'placeholder for the token and splice the new one in.',
    confidence: 'read-from-code',
  },
  {
    id: 'provider-input-built-per-turn',
    title: 'The provider\'s input is rebuilt from the FEN on every turn',
    where: [
      '`packages/chess-core/src/decision.ts` — `buildDecisionState()`',
      '`worker/src/game/handler.ts` — `handleMove()` (the reservation plan)',
    ],
    mechanism:
      '`decisionState()` renders the FEN, parses it back into fields and ' +
      'builds the board rows the contract asks for. It is built once per ' +
      'turn, on top of the FEN the replay already rendered.',
    evidence: ['`rules.decision-state.middlegame`: the cost of building it.'],
    optimisation:
      'Build the decision state from the position the replay already holds, ' +
      'rather than by parsing a FEN that was just rendered.',
    confidence: 'measured',
  },
  {
    id: 'guard-ledger-rewritten',
    title: 'The guard rewrites its whole reservation ledger on every decision',
    where: [
      '`worker/src/security/inference-guard.ts` — `sweepExpired()`, ' +
        '`decideReservation()`, `applyRelease()`',
    ],
    mechanism:
      'Every reservation and every release filters the reservation array to ' +
      'drop the expired entries and writes the whole state back. The array ' +
      'is bounded by `maxInFlight` (4 by default), so the cost is small and ' +
      'bounded — this is recorded so that it is not mistaken for a ' +
      'bottleneck.',
    evidence: [
      '`guard.decide-reserve`, `guard.apply-release`: the cost of the ' +
        'decision itself, on Node.',
    ],
    optimisation:
      'None needed. The ledger is bounded and small; the expensive part of ' +
      'the guard is the Durable Object storage transaction around it, which ' +
      'is measured as `store.durable.*`.',
    confidence: 'measured',
  },
  {
    id: 'telemetry-per-request',
    title: 'One telemetry line is written per request and per decision',
    where: [
      '`worker/src/services/log.ts` — `logEvent()`',
      '`worker/src/providers/log.ts` — `logProviderEvent()`',
    ],
    mechanism:
      'Every request, every decision and every branch writes one JSON line ' +
      'with `console.info`. In the Workers runtime that is a write to the ' +
      'deployment\'s log stream, which is not free, and it is on the path ' +
      'of every request.',
    evidence: [
      'Not measured directly: the telemetry line is stubbed out during the ' +
        'measurements in this report, so the numbers here do not include it.',
    ],
    optimisation:
      'Not a priority. If it ever becomes one, the fix is to write one line ' +
      'per request instead of one per event.',
    confidence: 'read-from-code',
  },
];
