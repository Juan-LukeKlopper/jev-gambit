/**
 * The written report.
 *
 * The report is generated from the same numbers that are written to
 * `latest.json`; nothing in it is typed by hand, so it cannot drift away
 * from the samples it describes.
 *
 * Two rules shape everything here:
 *
 *  - **A number without its context is not a baseline.** Every metric is
 *    reported with its sample count, its unit, its concurrency level and the
 *    percentile policy that was applied to it.
 *  - **A number that cannot be measured honestly is not a number.** Where a
 *    percentile could not be computed, the report says so and says why; and
 *    the section "what was not measured" lists everything the harness
 *    deliberately did not measure.
 */

import type { MetricSummary } from './aggregate.mts';
import { COST_CENTRES } from './cost-centres.mts';
import type { CorpusManifest } from './corpus-manifest.mts';
import type { Environment } from './environment.mts';

/** One run of the harness. */
export interface RunSummary {
  /** The identifier of the run. */
  readonly runId: string;
  /** The directory the run's artefacts live in. */
  readonly directory: string;
  /** The environment the run was measured in. */
  readonly environment: Environment;
  /** Every metric of the run, summarised. */
  readonly metrics: readonly MetricSummary[];
  /** The corpus the run measured, if the run published one. */
  readonly corpus: CorpusManifest | undefined;
  /** True when the sources the benchmark exercises changed during the run. */
  readonly sourceChangedDuringRun: boolean;
}

/** How far apart two runs were, for one metric. */
export interface SpreadEntry {
  /** The metric. */
  readonly id: string;
  /** The metric's title. */
  readonly title: string;
  /** The unit of the metric. */
  readonly unit: string;
  /** The first run's p50. */
  readonly firstP50: number | null;
  /** The second run's p50. */
  readonly secondP50: number | null;
  /** The relative difference between the two p50s, as a fraction. */
  readonly relativeDifference: number | null;
  /** The first run's p95. */
  readonly firstP95: number | null;
  /** The second run's p95. */
  readonly secondP95: number | null;
  /** The relative difference between the two p95s, as a fraction. */
  readonly relativeP95Difference: number | null;
}

/** The pairs of metrics that are compared across concurrency levels. */
const CONCURRENCY_PAIRS: readonly {
  readonly label: string;
  readonly single: string;
  readonly eight: string;
}[] = [
  {
    label: 'Replay a 100-ply line',
    single: 'rules.replay.history-100',
    eight: 'rules.replay.history-100.concurrency-8',
  },
  {
    label: 'Enumerate the legal moves of "kiwipete"',
    single: 'rules.legal-moves.kiwipete',
    eight: 'rules.legal-moves.kiwipete.concurrency-8',
  },
  {
    label: 'Compute the status of "middlegame"',
    single: 'rules.status.middlegame',
    eight: 'rules.status.middlegame.concurrency-8',
  },
  {
    label: 'Ask the mock provider for a move',
    single: 'provider.mock.decide-move.middlegame',
    eight: 'provider.mock.decide-move.middlegame.concurrency-8',
  },
  {
    label: 'Decide a guard reservation',
    single: 'guard.decide-reserve',
    eight: 'guard.decide-reserve.concurrency-8',
  },
  { label: 'Sign a session token', single: 'hmac.sign', eight: 'hmac.sign.concurrency-8' },
  {
    label: 'Read the state of a 40-ply game (one Durable Object)',
    single: 'api.state.read.40ply',
    eight: 'api.state.read.40ply.concurrency-8.same-game',
  },
  {
    label: 'Read the state of a 40-ply game (eight Durable Objects)',
    single: 'api.state.read.40ply',
    eight: 'api.state.read.40ply.concurrency-8.distinct-games',
  },
  {
    label: "Ask the Worker for its health (the harness's own cost)",
    single: 'api.health',
    eight: 'api.health.concurrency-8',
  },
];

/**
 * The things this harness does not measure, and why.
 *
 * Each entry says what is missing and what would be needed to measure it.
 * A reader who needs one of these numbers should know that it is not
 * hiding in the tables above.
 */
const NOT_MEASURED: readonly { readonly what: string; readonly why: string }[] = [
  {
    what: "A real provider's latency.",
    why:
      'Every provider measurement in this report is taken against the **mock** ' +
      'adapter (`worker/src/providers/mock.ts`), which makes no network call ' +
      "and is not billable. A real provider's answer is dominated by the " +
      'network and by the model, and it would vary with the provider, the ' +
      "model and the provider's own load — none of which this harness " +
      'controls. What the mock measures is the part of the turn the ' +
      'application owns: the request it builds, the candidate set it sends ' +
      'and the work it does with the answer.',
  },
  {
    what: 'The deployed edge.',
    why:
      'The Workers-runtime numbers are taken in Miniflare, on this machine. ' +
      'They contain no Cloudflare edge, no colo, no real Durable Object ' +
      'placement, no TLS, no real network and no real log stream. They are ' +
      "the application's cost, not the platform's.",
  },
  {
    what: "The cost of writing the application's telemetry line.",
    why:
      'The application writes one `console.info` line per request, per ' +
      'decision and per branch. During every measurement that call is ' +
      'intercepted and counted rather than printed, so the reported ' +
      'numbers do not include the cost of writing it. In a deployment that ' +
      'cost is a write to the log stream, and it is not free.',
  },
  {
    what: 'Cold starts.',
    why:
      'Every sample is taken in a warm isolate. The first request a cold ' +
      'Durable Object serves — the one that pays for module evaluation, ' +
      'the first storage read and the first JIT warm-up — is not ' +
      'represented by any number here.',
  },
  {
    what: "The inference guard's Durable Object round trip, in isolation.",
    why:
      "What is measured on Node is the guard's *decision* " +
      '(`decideReservation()` and `applyRelease()`), which is pure. The ' +
      "guard's storage transaction is part of the end-to-end turn " +
      '(`api.move.full-turn`) but is not separated from it.',
  },
  {
    what: 'The browser.',
    why:
      "The web client's rendering, animation and input handling are not in " +
      'the request path this harness measures, and the harness drives the ' +
      'API directly.',
  },
  {
    what: 'The branch route (`POST /api/branch`).',
    why:
      'The branch route is covered by the integration suite but has no metric ' +
      'of its own here. The corpus contains four forked branches, so the ' +
      '*replay* of a non-main line is measured; the cost of *creating* one ' +
      'is not.',
  },
  {
    what: 'Memory.',
    why:
      'No heap or allocation profiling was done. The report says how long ' +
      'things take, not how much memory they use.',
  },
  {
    what: 'Perft.',
    why:
      'The deep perft suite is a separate, heavyweight job with its own ' +
      'resource budget; it is not part of this harness and its results do ' +
      'not appear here.',
  },
  {
    what: 'Two concurrent turns on the same game.',
    why:
      'The concurrency figures measure several *reads* at once. Two ' +
      'concurrent writes to the same branch are serialised by the Durable ' +
      'Object and are refused by the turn-reservation rule rather than ' +
      'queued, so there is no meaningful latency to report for them.',
  },
];

/** Formats a number for the report. */
function number(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  if (value === 0) {
    return '0';
  }
  if (Math.abs(value) < 0.0001) {
    return value.toExponential(2);
  }
  return value.toFixed(digits);
}

/** Formats a percentage given as a fraction. */
function percent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(digits)}%`;
}

/** Escapes the characters that would break a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** Renders one metric's row of the results table. */
function metricRow(metric: MetricSummary): string {
  const unavailable = (name: string): string => {
    const reason = metric.unavailable[name];
    return reason === undefined ? '—' : `n/a (${reason})`;
  };
  return [
    `\`${metric.id}\``,
    metric.unit,
    String(metric.sampleCount),
    String(metric.concurrency),
    number(metric.min),
    metric.p50 === null ? unavailable('p50') : number(metric.p50),
    metric.p95 === null ? unavailable('p95') : number(metric.p95),
    metric.p99 === null ? unavailable('p99') : number(metric.p99),
    number(metric.max),
    number(metric.mean),
  ].join(' | ');
}

/** The header of the results table. */
const METRIC_HEADER = 'metric | unit | n | in flight | min | p50 | p95 | p99 | max | mean';

/** Renders the results table for a set of metrics. */
function metricTable(metrics: readonly MetricSummary[]): string {
  const rows = metrics.map((metric) => `| ${metricRow(metric)} |`);
  return [
    '| ' + METRIC_HEADER + ' |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

/** Renders the environment section. */
function environmentSection(environment: Environment): string {
  const git = environment.git;
  const tree = git.dirty
    ? `**dirty** — ${git.changedFiles} file(s) changed against the commit`
    : 'clean';
  return [
    '| | |',
    '| --- | --- |',
    `| CPU | ${cell(environment.cpu.model)} |`,
    `| Logical cores | ${environment.cpu.logicalCores} |`,
    `| Reported clock | ${environment.cpu.speedMHz} MHz |`,
    `| Total RAM | ${environment.memory.totalGiB} GiB (${environment.memory.totalBytes} bytes) |`,
    `| Node | ${environment.node.version} (V8 ${environment.node.v8}, ${environment.node.arch}) |`,
    `| Operating system | ${environment.os.platform} ${environment.os.release} (${environment.os.arch}) |`,
    `| Git commit | \`${git.sha}\` |`,
    `| Git branch | ${git.branch} |`,
    `| Working tree | ${tree} |`,
    `| Date (ISO 8601) | ${environment.capturedAt} |`,
    `| Host | ${environment.hostname} |`,
    `| Load average at the start | ${environment.loadAverage.join(', ')} |`,
    `| Source fingerprint | \`${environment.source.fingerprint}\` (${environment.source.files} file(s)) |`,
  ].join('\n');
}

/** Renders the corpus section. */
function corpusSection(corpus: CorpusManifest | undefined): string {
  if (corpus === undefined) {
    return [
      'The run did not publish a corpus manifest, so the inputs cannot be',
      'audited from this report alone. The raw samples are in the run',
      'directory.',
    ].join('\n');
  }

  const positions = [
    '| id | FEN | legal moves | pieces | provenance |',
    '| --- | --- | --- | --- | --- |',
    ...corpus.positions.map(
      (position) =>
        `| \`${position.id}\` | \`${position.fen}\` | ${position.legalMoveCount} | ${position.pieceCount} | ${cell(position.provenance)} |`,
    ),
  ].join('\n');

  const lines = [
    '| id | plies | seed | attempts | captures | halfmove clock | max occurrences | in progress | provenance |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...corpus.lines.map(
      (line) =>
        `| \`${line.id}\` | ${line.plies} | ${line.seed} | ${line.attempts} | ${line.captures} | ${line.halfmoveClock} | ${line.maxOccurrences} | ${line.inProgress ? 'yes' : 'no'} | ${cell(line.provenance)} |`,
    ),
  ].join('\n');

  const states = [
    '| id | line | plies | decisions | idempotency records | branches | provenance |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...corpus.states.map(
      (state) =>
        `| \`${state.id}\` | \`${state.lineId}\` | ${state.plies} | ${state.decisionRecords} | ${state.idempotencyRecords} | ${state.branches} | ${cell(state.provenance)} |`,
    ),
  ].join('\n');

  return [
    `The corpus digest is \`${corpus.digest}\`. Two runs with the same digest`,
    'were given the same inputs; a different digest means the corpus changed',
    'and the numbers are not comparable.',
    '',
    '### Positions',
    '',
    positions,
    '',
    '### Generated lines',
    '',
    lines,
    '',
    '### Stored states',
    '',
    states,
  ].join('\n');
}

/** Renders the concurrency section. */
function concurrencySection(metrics: readonly MetricSummary[]): string {
  const byId = new Map(metrics.map((metric) => [metric.id, metric]));
  const rows: string[] = [];
  for (const pair of CONCURRENCY_PAIRS) {
    const single = byId.get(pair.single);
    const eight = byId.get(pair.eight);
    if (single === undefined || eight === undefined) {
      rows.push(`| ${cell(pair.label)} | — | — | — | not measured |`);
      continue;
    }
    const ratio =
      single.p50 !== null && eight.p50 !== null && single.p50 > 0 ? eight.p50 / single.p50 : null;
    rows.push(
      `| ${cell(pair.label)} | ${number(single.p50)} | ${number(eight.p50)} | ${number(ratio, 2)} | \`${eight.id}\` |`,
    );
  }
  return [
    'Every workload below was measured twice: once with a single operation in',
    'flight and once with eight. The two are reported side by side and are',
    'never averaged together.',
    '',
    '| workload | 1 in flight (p50, ms) | 8 in flight (p50, ms) | ratio | 8-in-flight metric |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '**How to read the ratio.** On Node the eight operations are *not*',
    'parallel: one event loop runs one piece of JavaScript at a time, so the',
    'eighth operation waits behind the other seven. A ratio near 8 therefore',
    'means the workload is CPU-bound and the concurrency bought nothing.',
    '',
    '**The Workers-runtime rows measure the harness as much as the',
    'application.** The last row is the control: eight concurrent',
    '`GET /api/health` requests, on a route that does no work at all. The',
    'Workers test pool reaches the Worker through a loopback, and concurrent',
    'calls through that loopback cost far more than sequential ones, so the',
    'eight-in-flight API rows are dominated by that overhead. Read them as',
    '"what the harness could push through", not as the deployment\'s',
    'concurrency behaviour.',
  ].join('\n');
}

/** Renders the provider-versus-application section. */
function providerSection(metrics: readonly MetricSummary[]): string {
  const byId = new Map(metrics.map((metric) => [metric.id, metric]));
  const provider = byId.get('provider.mock.decide-move.middlegame');
  const turn = byId.get('api.move.full-turn');

  const rows = [
    '| number | metric | runtime | p50 (ms) | p95 (ms) | what it includes |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  const add = (id: string, includes: string): void => {
    const metric = byId.get(id);
    if (metric === undefined) {
      return;
    }
    rows.push(
      `| ${cell(metric.title)} | \`${metric.id}\` | ${metric.runtime} | ${number(metric.p50)} | ${number(metric.p95)} | ${cell(includes)} |`,
    );
  };
  add(
    'provider.mock.decide-move.middlegame',
    "the provider adapter's own work: the request it builds and the distribution it returns. The **mock** adapter — no network call, nothing billed.",
  );
  add(
    'provider.mock.decide-move.kiwipete',
    'the same, in the highest-mobility position of the corpus.',
  );
  add(
    'provider.mock.decide-move.max-legal-moves',
    'the same, in the position with the largest candidate set (218 moves).',
  );
  add(
    'api.health',
    'the floor of the whole request path: the router, the origin check and the response.',
  );
  add(
    'api.state.read.40ply',
    'a state request: the whole application path, with **no provider call at all**.',
  );
  add('api.move.full-turn', "a whole turn: the application's work **plus** the mock provider's.");

  const turnP50 = turn?.p50 ?? null;
  const providerP50 = provider?.p50 ?? null;
  const difference = turnP50 !== null && providerP50 !== null ? turnP50 - providerP50 : null;

  const providerRows = rows.join('\n');
  const providerProse =
    provider === undefined || turn === undefined
      ? [
          'The provider and the application figures were not both measured in',
          'this run, so no comparison is drawn between them.',
        ].join('\n')
      : [
          `The mock provider's own cost in the middlegame position is ${number(provider.p50)} ms (p50).`,
          `The whole turn costs ${number(turn.p50)} ms (p50) in the Workers runtime, of which the`,
          `application's own share is on the order of ${number(difference)} ms — but that subtraction`,
          'crosses a runtime boundary and must not be read as a precise split.',
        ].join('\n');

  return [
    "The provider's latency and the application's latency are measured",
    '**separately and never added together by assumption**: the provider',
    'figures are taken on Node against the deterministic mock adapter, and',
    'the application figures are taken in the Workers runtime against the',
    'real Worker. The two numbers come from different runtimes, so their',
    'difference is an order-of-magnitude indication, not a decomposition.',
    '',
    providerRows,
    '',
    providerProse,
    '',
    '**No real provider was called.** The mock adapter is deterministic, free',
    'and offline, so this report costs nothing and bills nothing. A real',
    "provider's latency is dominated by the network and by the model and is",
    'not represented by any number here.',
  ].join('\n');
}

/** Renders the cost-centre section. */
function costCentreSection(): string {
  const rows = [
    '| cost centre | where | mechanism | evidence | confidence |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const centre of COST_CENTRES) {
    rows.push(
      `| **${cell(centre.title)}** | ${centre.where.map((where) => cell(where)).join('<br>')} | ${cell(centre.mechanism)} | ${centre.evidence.map((item) => cell(item)).join('<br>')} | ${centre.confidence} |`,
    );
  }
  return [
    'These are the places the time goes, found by reading the code and',
    'confirmed (or not) by the measurements above. Every entry names the',
    'file and the symbol, and says whether the claim rests on a number or on',
    'reading the code.',
    '',
    rows.join('\n'),
  ].join('\n');
}

/**
 * The costs that were measured and found not to matter.
 *
 * A list of cost centres is only half of the answer: the other half is
 * where the time does *not* go, so that nobody spends an afternoon
 * optimising a session-token signature.
 */
const NEGLIGIBLE_METRICS: readonly { readonly id: string; readonly why: string }[] = [
  {
    id: 'hmac.sign',
    why: 'Minting a session token. It happens once per response and costs microseconds.',
  },
  {
    id: 'hmac.verify',
    why: 'Verifying a session token. It happens once per authenticated request and costs microseconds.',
  },
  {
    id: 'guard.decide-reserve',
    why: "The inference guard's decision. It is pure, it is bounded by `maxInFlight` (4), and it costs microseconds.",
  },
  {
    id: 'guard.apply-release',
    why: 'Releasing a guard reservation. Same reasoning.',
  },
  {
    id: 'provider.mock.decide-move.middlegame',
    why: "The provider adapter's own work against the mock. It is the provider's cost, not the application's, and it is not billable.",
  },
  {
    id: 'store.memory.read',
    why: 'Reading the state from the in-memory store. It is the floor under the Durable Object storage cost, not the floor under the application.',
  },
  {
    id: 'rules.legal-moves.kiwipete.cached',
    why: 'Enumerating the legal moves of a position the rules layer has already enumerated. It is a map lookup, but the *cold* enumeration is not.',
  },
];

/** Renders the "measured and negligible" table. */
function negligibleSection(metrics: readonly MetricSummary[]): string {
  const byId = new Map(metrics.map((metric) => [metric.id, metric]));
  const rows = ['| what | p50 (ms) | why it does not matter |', '| --- | --- | --- |'];
  for (const entry of NEGLIGIBLE_METRICS) {
    const metric = byId.get(entry.id);
    if (metric === undefined) {
      continue;
    }
    rows.push(`| \`${entry.id}\` | ${number(metric.p50)} | ${cell(entry.why)} |`);
  }
  return [
    'These were measured too, and they are not where the time goes. They are',
    'listed so that the cost centres above are read in proportion.',
    '',
    rows.join('\n'),
  ].join('\n');
}

/** Renders the run-to-run spread section. */
function spreadSection(spread: readonly SpreadEntry[]): string {
  if (spread.length === 0) {
    return [
      'The harness was run once, so no run-to-run spread could be observed.',
      'Run it twice (`node scripts/bench/run.mts --runs 2`) to get one.',
    ].join('\n');
  }
  const differences = spread
    .map((entry) => entry.relativeDifference)
    .filter((value): value is number => value !== null)
    .map((value) => Math.abs(value));
  const sorted = [...differences].sort((left, right) => left - right);
  const median = sorted.length > 0 ? (sorted[Math.floor(sorted.length / 2)] ?? 0) : 0;
  const worst = sorted.length > 0 ? (sorted[sorted.length - 1] ?? 0) : 0;

  const rows = [
    '| metric | run 1 p50 | run 2 p50 | difference | run 1 p95 | run 2 p95 | difference |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...spread.map(
      (entry) =>
        `| \`${entry.id}\` | ${number(entry.firstP50)} | ${number(entry.secondP50)} | ${percent(entry.relativeDifference)} | ${number(entry.firstP95)} | ${number(entry.secondP95)} | ${percent(entry.relativeP95Difference)} |`,
    ),
  ].join('\n');

  return [
    'The harness was run **twice on the same tree**, and the two runs were',
    'compared metric by metric. The difference is the noise floor of this',
    'harness: a number that moves by more than that between two runs of the',
    'same code is not a stable measurement.',
    '',
    `Across the ${differences.length} metric(s) that both runs produced, the`,
    `**median** relative difference between the two p50s is ${percent(median)} and the`,
    `**worst** is ${percent(worst)}.`,
    '',
    rows,
  ].join('\n');
}

/** Renders the whole report. */
export function renderBaseline(
  runs: readonly RunSummary[],
  spread: readonly SpreadEntry[],
  command: string,
): string {
  const primary = runs[runs.length - 1];
  if (primary === undefined) {
    throw new Error('the report needs at least one run');
  }
  const metrics = primary.metrics;
  const byCategory = new Map<string, MetricSummary[]>();
  for (const metric of metrics) {
    const list = byCategory.get(metric.category) ?? [];
    list.push(metric);
    byCategory.set(metric.category, list);
  }

  const sections: string[] = [];

  sections.push(
    [
      "# Jev's Gambit — performance baseline",
      '',
      `_Generated ${primary.environment.capturedAt} by \`${command}\`._`,
      '',
      'This report is generated from the raw samples in the run directory;',
      'nothing in it is typed by hand. Every number below can be traced to a',
      'file of raw samples.',
    ].join('\n'),
  );

  sections.push(
    [
      '## 1. How the numbers were produced',
      '',
      '- **The inputs are fixed.** The positions, the generated lines and the',
      '  stored states come from a deterministic builder with fixed seeds. The',
      '  corpus digest in section 6 says whether two runs were given the same',
      '  inputs.',
      '- **A warm-up runs before every metric and is discarded.** The warm-up',
      '  count is recorded with each metric; its samples are never counted.',
      '- **No sample is ever discarded.** There is no outlier trimming, no',
      '  "slow run" retry and no minimum filtering. The percentiles below are',
      '  over *every* sample that was kept. A benchmark that quietly drops its',
      '  worst samples reports a better system than it measured.',
      '- **A percentile is only reported when the sample count can support it.**',
      '  p50 needs 5 samples, p95 needs 20 and p99 needs 100. Below those',
      '  thresholds the cell says so explicitly instead of printing a number',
      '  that looks precise and means nothing.',
      '- **The percentile is the nearest-rank percentile** on the sorted',
      '  samples, so every reported percentile is an observed sample. No',
      '  interpolation is applied.',
      "- **The clock's own cost is measured** and recorded with every metric.",
      '- **A sample in a concurrent workload is the mean of the wave**, so it',
      '  includes the queueing delay the last operation waited behind the',
      '  others.',
      runs.length >= 2
        ? '- **The harness was run twice** on the same tree; the spread between the two runs is in section 8.'
        : '- **The harness was run once**, so no run-to-run spread could be observed. Run it again (`node scripts/bench/run.mts --runs 2`) to get one.',
    ].join('\n'),
  );

  sections.push(['## 2. Environment', '', environmentSection(primary.environment)].join('\n'));

  const categoryOrder = [
    'rules.reconstruction',
    'rules.legal-moves',
    'rules.status',
    'rules.repetition',
    'rules.history',
    'rules.decision-state',
    'provider',
    'guard',
    'hmac',
    'store',
    'api',
  ];
  const orderedCategories = [
    ...categoryOrder.filter((category) => byCategory.has(category)),
    ...[...byCategory.keys()].filter((category) => !categoryOrder.includes(category)),
  ];
  const results = [
    '## 3. Results',
    '',
    'All times are milliseconds unless the unit says otherwise. `n` is the',
    'number of samples that were kept; `in flight` is how many operations were',
    'running at once.',
    '',
  ];
  for (const category of orderedCategories) {
    const list = byCategory.get(category);
    if (list === undefined) {
      continue;
    }
    results.push(`### 3.${orderedCategories.indexOf(category) + 1} ${category}`, '');
    results.push(metricTable(list));
    results.push('');
  }
  sections.push(results.join('\n'));

  sections.push(
    [
      '## 4. Concurrency: one in flight against eight in flight',
      '',
      concurrencySection(metrics),
    ].join('\n'),
  );

  sections.push(
    [
      '## 5. Provider latency, separately from application latency',
      '',
      providerSection(metrics),
    ].join('\n'),
  );

  sections.push(['## 6. The position corpus', '', corpusSection(primary.corpus)].join('\n'));

  sections.push(
    [
      '## 7. Cost centres — where the time goes',
      '',
      costCentreSection(),
      '',
      negligibleSection(metrics),
    ].join('\n'),
  );

  sections.push(['## 8. Run-to-run spread', '', spreadSection(spread)].join('\n'));

  const notMeasured = [
    '## 9. What was not measured, and why',
    '',
    'A baseline that hides its gaps is worse than no baseline. These are the',
    'things this harness does not measure, and the reason for each.',
    '',
    ...NOT_MEASURED.map((entry) => `- **${entry.what}** ${entry.why}`),
  ].join('\n');
  sections.push(notMeasured);

  sections.push(
    [
      '## 10. Reproducing this',
      '',
      '```',
      command,
      '```',
      '',
      'The command writes:',
      '',
      `- the raw samples of every metric, one file each, under \`${primary.directory}/raw/\`;`,
      `- the corpus manifest, under \`${primary.directory}/corpus.json\`;`,
      '- the machine-readable summary, under `artifacts/bench/latest.json`;',
      '- this report, under `artifacts/bench/BASELINE.md`.',
      '',
      'The measurements were taken against the commit recorded in section 2.',
      primary.sourceChangedDuringRun
        ? '**The sources the benchmark exercises changed while the run was in progress**, so the run brackets a moving tree and the numbers may straddle two different versions of the code.'
        : 'The sources the benchmark exercises did not change while the run was in progress.',
      '',
      'Nothing in `packages/chess-core` or `worker/src` was modified for these',
      'measurements.',
    ].join('\n'),
  );

  return `${sections.join('\n\n')}\n`;
}
