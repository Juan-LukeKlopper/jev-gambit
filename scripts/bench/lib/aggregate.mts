/**
 * The aggregation: raw samples in, percentiles out.
 *
 * The percentile policy is stated here, once, and applied everywhere:
 *
 *  - **p50** needs at least 5 samples;
 *  - **p95** needs at least 20 samples;
 *  - **p99** needs at least 100 samples.
 *
 * Below those thresholds the percentile is reported as `null` *with the
 * reason*, never as a number. A p99 over five samples is a number that
 * looks precise and means nothing, and printing it would be a lie told
 * quietly.
 *
 * The percentile itself is the *nearest-rank* percentile on the sorted
 * samples: the value at index `ceil(p/100 * n) - 1`. It needs no
 * interpolation, so every reported percentile is an observed sample.
 */

import type { RawRecord } from './measure.mts';

/** The sample counts each percentile needs. */
export const PERCENTILE_MINIMUM_SAMPLES = {
  p50: 5,
  p95: 20,
  p99: 100,
} as const;

/** The percentile names the harness reports. */
export type PercentileName = keyof typeof PERCENTILE_MINIMUM_SAMPLES;

/** The summary of one metric. */
export interface MetricSummary {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly unit: string;
  readonly description: string;
  readonly runtime: string;
  readonly concurrency: number;
  readonly batchSize: number;
  readonly warmupIterations: number;
  readonly sampleCount: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly p99: number | null;
  /** Why a percentile is missing, when it is. */
  readonly unavailable: Readonly<Record<string, string>>;
  readonly notes: readonly string[];
  readonly meta: Readonly<Record<string, unknown>>;
}

/** The nearest-rank percentile of a sorted array. */
export function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) {
    return Number.NaN;
  }
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  const value = sorted[index];
  return value ?? Number.NaN;
}

/** Summarises one metric's raw samples. */
export function summarise(record: RawRecord): MetricSummary {
  const sorted = [...record.samples].sort((left, right) => left - right);
  const count = sorted.length;
  const unavailable: Record<string, string> = {};

  const total = sorted.reduce((sum, value) => sum + value, 0);
  const mean = count > 0 ? total / count : Number.NaN;

  const p50 = count >= PERCENTILE_MINIMUM_SAMPLES.p50 ? percentile(sorted, 0.5) : null;
  const p95 = count >= PERCENTILE_MINIMUM_SAMPLES.p95 ? percentile(sorted, 0.95) : null;
  const p99 = count >= PERCENTILE_MINIMUM_SAMPLES.p99 ? percentile(sorted, 0.99) : null;

  if (p50 === null) {
    unavailable.p50 = `only ${count} sample(s); p50 needs at least ${PERCENTILE_MINIMUM_SAMPLES.p50}`;
  }
  if (p95 === null) {
    unavailable.p95 = `only ${count} sample(s); p95 needs at least ${PERCENTILE_MINIMUM_SAMPLES.p95}`;
  }
  if (p99 === null) {
    unavailable.p99 = `only ${count} sample(s); p99 needs at least ${PERCENTILE_MINIMUM_SAMPLES.p99}`;
  }

  return {
    id: record.id,
    title: record.title,
    category: record.category,
    unit: record.unit,
    description: record.description,
    runtime: record.runtime,
    concurrency: record.concurrency,
    batchSize: record.batchSize,
    warmupIterations: record.warmupIterations,
    sampleCount: count,
    min: sorted[0] ?? Number.NaN,
    max: sorted[count - 1] ?? Number.NaN,
    mean,
    p50,
    p95,
    p99,
    unavailable,
    notes: record.notes,
    meta: record.meta,
  };
}

/** Rounds a number for the report, keeping enough digits to be useful. */
export function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
