/**
 * Scenario: publish the corpus.
 *
 * The corpus is the benchmark's input. A run whose inputs cannot be audited
 * is a run whose numbers cannot be compared, so the corpus is published
 * alongside the samples: every position, every generated line and every
 * stored state, each with its provenance and the seed it was built from.
 *
 * The manifest also carries a digest. Two runs with the same digest were
 * given the same inputs; a different digest means the corpus changed and
 * the numbers are not comparable.
 */

import { it } from 'vitest';

import { corpusManifest } from '../../lib/corpus.mts';
import { publishCorpus } from '../../lib/writers.mts';

it('publishes the corpus the scenarios measured', async () => {
  const manifest = corpusManifest();
  await publishCorpus(manifest);
});
