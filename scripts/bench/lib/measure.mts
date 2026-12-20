/**
 * The measurement primitives.
 *
 * Everything the harness measures goes through {@link measure}, so every
 * number in the report is produced the same way:
 *
 *  - a **warm-up phase** runs the workload and is *discarded* - it exists to
 *    let the JIT, the inline caches and the allocator settle, and its
 *    samples are never counted;
 *  - every **sample** is one measured operation (or the mean of a batch of
 *    operations, when the runtime's clock is too coarse to time a single
 *    one - see `batchSize`);
 *  - **no sample is ever discarded**. There is no outlier trimming, no
 *    "slow run" retry, no minimum filtering. A benchmark that quietly drops
 *    its worst samples reports a better system than it measured.
 */

/** The unit a metric is reported in. */
export type BenchUnit = 'ms' | 'us' | 'bytes' | 'count';

/** Which runtime produced a sample. */
export type BenchRuntime = 'node' | 'workers';

/** One metric's raw samples, exactly as they were measured. */
export interface RawRecord {
  /** The stable identifier of the metric. */
  readonly id: string;
  /** A human-readable name. */
  readonly title: string;
  /** The group the metric belongs to. */
  readonly category: string;
  /** The unit of the samples. */
  readonly unit: BenchUnit;
  /** What the metric measures. */
  readonly description: string;
  /** The runtime the samples came from. */
  readonly runtime: BenchRuntime;
  /** How many operations were in flight at once. */
  readonly concurrency: number;
  /** How many operations each sample covers. */
  readonly batchSize: number;
  /** How many warm-up iterations ran and were discarded. */
  readonly warmupIterations: number;
  /** How many samples were kept. */
  readonly sampleCount: number;
  /** The samples themselves, in the order they were measured. */
  readonly samples: readonly number[];
  /** Anything a reader needs to know about how the numbers were produced. */
  readonly notes: readonly string[];
  /** Extra facts about the metric (positions, seeds, byte counts, ...). */
  readonly meta: Readonly<Record<string, unknown>>;
}

/** How to measure one metric. */
export interface MeasureOptions {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly unit: BenchUnit;
  readonly description: string;
  readonly runtime: BenchRuntime;
  /** How many operations run at once. Defaults to 1. */
  readonly concurrency?: number;
  /**
   * How many operations one sample covers.
   *
   * The Workers runtime's `performance.now()` has a resolution of one
   * millisecond, so a single sub-millisecond operation cannot be timed
   * there at all. For those metrics a sample is the *mean* of `batchSize`
   * operations, and the batch size is recorded with the samples.
   */
  readonly batchSize?: number;
  /** How many warm-up iterations to run and discard. */
  readonly warmup: number;
  /** How many samples to keep. */
  readonly samples: number;
  /**
   * How long the measured phase may take, in milliseconds.
   *
   * The operations a metric measures cost wildly different amounts: a token
   * signature takes microseconds, and the replay of a 400-ply line takes
   * seconds. A fixed sample count would therefore either take hours or
   * measure nothing.
   *
   * When a budget is given, the sample count is chosen so that the measured
   * phase lasts about that long: the count is the budget divided by the
   * cost of one operation, clamped to the range the report can say
   * something about. The count that was actually used is recorded with the
   * samples, and the report prints it - so a metric with few samples says
   * so rather than pretending otherwise.
   */
  readonly budgetMs?: number;
  readonly notes?: readonly string[];
  readonly meta?: Readonly<Record<string, unknown>>;
  /**
   * Work that happens *outside* the timed region.
   *
   * Some metrics need an object that is built fresh for every sample but
   * whose construction is not part of what is being measured - the cost of
   * enumerating legal moves, for instance, is not the cost of constructing
   * the position it is enumerated from.
   */
  readonly prepare?: () => void;
  /** The workload a sample measures. */
  readonly run: () => void | Promise<void>;
}

/**
 * The fewest samples a metric may keep.
 *
 * Five samples are the smallest number the p50 policy accepts, so a metric
 * with fewer samples than this would have no percentile at all.
 */
export const MINIMUM_SAMPLES = 5;

/**
 * The cost of the clock itself.
 *
 * Every measured duration contains one `performance.now()` call's worth of
 * overhead. On Node the clock is cheap enough to ignore; in the Workers
 * runtime it is a whole millisecond, which is why the batch sizes there are
 * large. The measured overhead is recorded with every metric so the reader
 * can judge the small numbers for what they are.
 */
export function timerOverheadMs(iterations = 2000): number {
  const values: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const before = globalThis.performance.now();
    const after = globalThis.performance.now();
    values.push(after - before);
  }
  values.sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  const value = values[middle];
  return value ?? 0;
}

/** Runs a workload and returns its raw samples. */
export async function measure(options: MeasureOptions): Promise<RawRecord> {
  const concurrency = options.concurrency ?? 1;
  // With several operations in flight, one sample covers the whole wave; the
  // sample is therefore the wave's duration divided by the number of
  // operations in it, i.e. the mean latency an operation experienced while
  // the wave was running - queueing delay included.
  const batchSize = options.batchSize ?? concurrency;
  const budget = options.budgetMs;

  // The warm-up phase: run the workload, throw the results away.
  //
  // The warm-up is also where the cost of one operation is learned, so it
  // is stopped early when a budget is set: a warm-up that costs more than
  // a quarter of the budget would leave too little of it for the samples.
  //
  // Each warm-up iteration is timed on its own, and the *fastest* of them is
  // used as the cost of one operation. The fastest iteration is the one
  // that ran against a warm runtime; the first iteration of a phase is
  // often several times slower, and using its average would size the sample
  // count for the cold case rather than for the steady state.
  const warmupStarted = globalThis.performance.now();
  const warmupCosts: number[] = [];
  while (warmupCosts.length < options.warmup) {
    options.prepare?.();
    const iterationStarted = globalThis.performance.now();
    await runBatch(options.run, concurrency);
    warmupCosts.push(globalThis.performance.now() - iterationStarted);
    if (budget !== undefined && globalThis.performance.now() - warmupStarted > budget / 4) {
      break;
    }
  }
  const warmupElapsed = globalThis.performance.now() - warmupStarted;
  const costPerOperation = warmupCosts.length > 0 ? Math.min(...warmupCosts) : 0;
  const warmupMean = warmupCosts.length > 0 ? warmupElapsed / warmupCosts.length : 0;

  // How many samples the budget allows.
  let sampleCount = options.samples;
  if (budget !== undefined && costPerOperation > 0) {
    const affordable = Math.floor(budget / costPerOperation);
    sampleCount = Math.min(options.samples, Math.max(MINIMUM_SAMPLES, affordable));
  }

  const samples: number[] = [];
  for (let index = 0; index < sampleCount; index += 1) {
    options.prepare?.();
    const before = globalThis.performance.now();
    await runBatch(options.run, concurrency);
    const after = globalThis.performance.now();
    samples.push((after - before) / batchSize);
  }

  const overhead = timerOverheadMs();
  const notes = [
    ...(options.notes ?? []),
    `Warm-up: ${warmupCosts.length} iteration(s) run and discarded before the first sample was kept.`,
    'No sample was discarded, trimmed or filtered: the reported percentiles are over every sample kept.',
    `Clock overhead measured on this machine: ${overhead.toFixed(6)} ms per measurement.`,
  ];
  if (budget !== undefined) {
    notes.push(
      `The sample count was chosen so that the measured phase lasts about ${budget} ms: ` +
        `one operation costs about ${costPerOperation.toFixed(4)} ms (the fastest warm-up ` +
        `iteration; the warm-up iterations averaged ${warmupMean.toFixed(4)} ms), so ` +
        `${sampleCount} sample(s) were kept (the requested maximum was ${options.samples}).`,
    );
  }
  if (sampleCount < options.samples) {
    notes.push(
      `Fewer samples were kept than were requested (${sampleCount} of ${options.samples}), so the ` +
        'higher percentiles may be missing. The reason is in the note above.',
    );
  }

  return {
    id: options.id,
    title: options.title,
    category: options.category,
    unit: options.unit,
    description: options.description,
    runtime: options.runtime,
    concurrency,
    batchSize,
    warmupIterations: warmupCosts.length,
    sampleCount: samples.length,
    samples,
    notes,
    meta: { ...(options.meta ?? {}), timerOverheadMs: overhead },
  };
}

/**
 * Runs the workload `concurrency` times, all at once.
 *
 * The concurrency is the point of the metric: a Durable Object serves one
 * request at a time, and a Node event loop runs one piece of JavaScript at
 * a time, so "eight requests in flight" means something different in each
 * place. The measured duration covers the whole wave.
 */
async function runBatch(run: () => void | Promise<void>, concurrency: number): Promise<void> {
  if (concurrency <= 1) {
    await run();
    return;
  }
  await Promise.all(Array.from({ length: concurrency }, async () => run()));
}
