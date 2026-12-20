/**
 * Scenario: how long does the retention policy take?
 *
 * Every committed turn runs the retention policy over the game's records
 * before it writes the state back: `pruneIdempotency()` bounds the
 * idempotency records by age and by count, and `pruneDecisions()` bounds the
 * decision records by count, compacting the ones it evicts.
 *
 * Two states are measured, because they cost different things:
 *
 *  - the **ordinary** state, which is well under both caps. `pruneDecisions`
 *    returns it unchanged - it does not even copy the map - but
 *    `pruneIdempotency` still filters and sorts every record;
 *  - the **over-cap** state, where the policy has to evict. There the
 *    decision map *is* copied and the records are compacted.
 *
 * The second one is not an ordinary state; it is measured so that the cost
 * of the *worst* case is on the record rather than guessed at.
 */

import { it } from 'vitest';

import {
  MAX_COMPLETED_IDEMPOTENCY_RECORDS,
  MAX_DECISION_RECORDS,
  pruneDecisions,
  pruneIdempotency,
} from '../../../../worker/src/game/limits.js';
import type { DecisionRecord, IdempotencyRecord } from '../../../../worker/src/game/state.js';
import { corpus } from '../../lib/corpus.mts';
import {
  DECISION_RECORDS,
  IDEMPOTENCY_RECORDS,
  realisticGameState,
} from '../../lib/game-state.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

/** The moment the policy is evaluated at. */
const NOW = 1_700_000_000_000;

/** The branches whose decisions are never compacted. */
const PROTECTED = new Set(['main']);

it('records the cost of the retention policy', async () => {
  const built = corpus();
  const line = built.lines.find((candidate) => candidate.id === 'history-398');
  if (line === undefined) {
    throw new Error('the corpus has no line "history-398"');
  }
  const state = realisticGameState(line, NOW);

  const ordinary = await measure({
    id: 'store.retention.prune',
    title: 'Run the retention policy over an ordinary game state',
    category: 'store',
    unit: 'ms',
    description:
      'Run `pruneIdempotency()` and `pruneDecisions()` from ' +
      '`worker/src/game/limits.ts` over a state that holds ' +
      `${DECISION_RECORDS} decision records and ${IDEMPOTENCY_RECORDS} ` +
      'idempotency records - the state of an ordinary game at the ply cap.',
    runtime: 'node',
    warmup: 200,
    samples: 600,
    budgetMs: 30000,
    notes: [
      `The state is under both caps (\`MAX_DECISION_RECORDS\` is ` +
        `${MAX_DECISION_RECORDS}, \`MAX_COMPLETED_IDEMPOTENCY_RECORDS\` is ` +
        `${MAX_COMPLETED_IDEMPOTENCY_RECORDS}), so \`pruneDecisions()\` ` +
        'returns the map unchanged and only `pruneIdempotency()` does ' +
        'real work.',
    ],
    meta: {
      decisionRecords: DECISION_RECORDS,
      idempotencyRecords: IDEMPOTENCY_RECORDS,
      maxDecisionRecords: MAX_DECISION_RECORDS,
      maxCompletedIdempotencyRecords: MAX_COMPLETED_IDEMPOTENCY_RECORDS,
    },
    run: () => {
      pruneIdempotency(state.idempotency, { now: NOW });
      pruneDecisions(state.decisions, { protectedBranchIds: PROTECTED });
    },
  });
  await publishRecord(ordinary);

  // A state that is *over* the caps: the policy has to evict, and evicting
  // a decision compacts it, which copies the record.
  const baseDecision = state.decisions['dec-00000000'];
  if (baseDecision === undefined) {
    throw new Error('the realistic state holds no decision record');
  }
  const baseIdempotency = state.idempotency['idem-00000000'];
  if (baseIdempotency === undefined) {
    throw new Error('the realistic state holds no idempotency record');
  }

  const overCapDecisions: Record<string, DecisionRecord> = {};
  for (let index = 0; index < MAX_DECISION_RECORDS + 64; index += 1) {
    const id = `dec-${index.toString().padStart(8, '0')}`;
    overCapDecisions[id] = {
      ...baseDecision,
      id,
      branchId: index % 2 === 0 ? 'main' : `branch-${index % 4}`,
      recordedAt: NOW - index * 1000,
    };
  }
  const overCapIdempotency: Record<string, IdempotencyRecord> = {};
  for (let index = 0; index < MAX_COMPLETED_IDEMPOTENCY_RECORDS + 32; index += 1) {
    const key = `idem-${index.toString().padStart(8, '0')}`;
    overCapIdempotency[key] = {
      ...baseIdempotency,
      startedAt: NOW - index * 1000,
    };
  }

  const overCap = await measure({
    id: 'store.retention.prune.over-cap',
    title: 'Run the retention policy over a state that is over the caps',
    category: 'store',
    unit: 'ms',
    description:
      'Run `pruneIdempotency()` and `pruneDecisions()` over a state that ' +
      `holds ${MAX_DECISION_RECORDS + 64} decision records and ` +
      `${MAX_COMPLETED_IDEMPOTENCY_RECORDS + 32} idempotency records, so ` +
      'that the policy has to evict and compact.',
    runtime: 'node',
    warmup: 50,
    samples: 200,
    budgetMs: 30000,
    notes: [
      'This is the worst case, not an ordinary one: the policy evicts ' +
        'records and compacts the decisions it evicts, which copies them.',
    ],
    meta: {
      decisionRecords: MAX_DECISION_RECORDS + 64,
      idempotencyRecords: MAX_COMPLETED_IDEMPOTENCY_RECORDS + 32,
    },
    run: () => {
      pruneIdempotency(overCapIdempotency, { now: NOW });
      pruneDecisions(overCapDecisions, { protectedBranchIds: PROTECTED });
    },
  });
  await publishRecord(overCap);
});
