/**
 * The benchmark runner.
 *
 * One command runs everything:
 *
 * ```
 * node scripts/bench/run.mts
 * ```
 *
 * What it does, in order:
 *
 *  1. it opens a small HTTP server on the loopback interface — the *sink* —
 *     which collects the raw samples. The sink exists because the Workers
 *     runtime cannot write files at all (`node:fs` in workerd refuses every
 *     write), so a scenario running there has no way to put its samples on
 *     disk;
 *  2. it runs the three test projects, one after another, so that they never
 *     compete for the same cores:
 *
 *      - `bench-node` — the rules layer, the provider adapter, the guard and
 *        the session signing, on Node;
 *      - `bench-api` — the real Worker, in the real Workers runtime, against
 *        the real Durable Objects;
 *      - `bench-store` — the application's own store, against real Durable
 *        Object storage;
 *
 *  3. it writes the raw samples, the corpus manifest, the machine-readable
 *     summary (`artifacts/bench/latest.json`) and the written report
 *     (`artifacts/bench/BASELINE.md`).
 *
 * The harness is run **twice** by default, so that the report can state the
 * spread between two runs of the same code instead of asserting that the
 * numbers are stable. `--runs 1` does a single run.
 *
 * Nothing in the repository's own code is modified or optimised: the
 * benchmark measures the code as it is.
 */

import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join, relative as relativePath } from 'node:path';

import { summarise } from './lib/aggregate.mts';
import type { CorpusManifest } from './lib/corpus-manifest.mts';
import { captureEnvironment, REPO_ROOT } from './lib/environment.mts';
import { formatJson, formatMarkdown } from './lib/format.mts';
import type { RawRecord } from './lib/measure.mts';
import { renderBaseline, type RunSummary, type SpreadEntry } from './lib/report.mts';

/** Where the artefacts go. */
const ARTEFACTS = join(REPO_ROOT, 'artifacts', 'bench');

/** The command the report quotes. */
const DOCUMENTED_COMMAND = 'node scripts/bench/run.mts';

/** The test projects, in the order they are run. */
const PROJECTS: readonly { readonly name: string; readonly config: string }[] = [
  { name: 'node', config: 'scripts/bench/vitest.node.config.mts' },
  { name: 'api', config: 'scripts/bench/vitest.api.config.mts' },
  { name: 'store', config: 'scripts/bench/vitest.store.config.mts' },
];

/** The vitest entry point. */
const VITEST = join(REPO_ROOT, 'node_modules', 'vitest', 'vitest.mjs');

/** What the runner was asked to do. */
interface Options {
  /** How many times the harness runs. */
  readonly runs: number;
  /** Which test projects to run; every project when this is empty. */
  readonly only: readonly string[];
}

/** Parses the command line. */
function parseOptions(argv: readonly string[]): Options {
  let runs = 2;
  let only: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--runs') {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 1) {
        throw new Error(
          `--runs needs a whole number of at least 1, not "${String(argv[index + 1])}"`,
        );
      }
      runs = value;
      index += 1;
      continue;
    }
    if (argument?.startsWith('--runs=')) {
      const value = Number(argument.slice('--runs='.length));
      if (!Number.isInteger(value) || value < 1) {
        throw new Error(
          `--runs needs a whole number of at least 1, not "${argument.slice('--runs='.length)}"`,
        );
      }
      runs = value;
      continue;
    }
    if (argument === '--only') {
      const value = String(argv[index + 1]);
      if (!PROJECTS.some((project) => project.name === value)) {
        throw new Error(
          `--only needs the name of a test project (${PROJECTS.map((project) => project.name).join(', ')}), not "${value}"`,
        );
      }
      only = [value];
      index += 1;
      continue;
    }
    if (argument?.startsWith('--only=')) {
      const value = argument.slice('--only='.length);
      if (!PROJECTS.some((project) => project.name === value)) {
        throw new Error(
          `--only needs the name of a test project (${PROJECTS.map((project) => project.name).join(', ')}), not "${value}"`,
        );
      }
      only = [value];
      continue;
    }
    if (argument === '--help' || argument === '-h') {
      process.stdout.write(
        [
          'Usage: node scripts/bench/run.mts [--runs N] [--only PROJECT]',
          '',
          '  --runs N         how many times the harness runs (default 2).',
          '                   Two runs are the default so that the report can',
          '                   state the run-to-run spread.',
          '  --only PROJECT   run one test project only (node, api or store).',
          '                   Useful while developing a scenario.',
          '',
        ].join('\n'),
      );
      process.exit(0);
    }
    throw new Error(`unknown argument: ${String(argument)}`);
  }
  return { runs, only };
}

/** Writes a line to the runner's output. */
function say(message: string): void {
  process.stdout.write(`${message}\n`);
}

/** The sink: the HTTP server that collects the raw samples. */
interface Sink {
  /** The address the scenarios publish to. */
  readonly url: string;
  /** The directory the samples are written into. */
  target: string;
  /** How many records have been received. */
  readonly received: number;
  /** Stops the server. */
  close(): Promise<void>;
}

/** Reads a request's whole body. */
async function readBody(request: IncomingMessage): Promise<string> {
  const decoder = new TextDecoder();
  let body = '';
  const stream: AsyncIterable<string | Uint8Array> = request;
  for await (const chunk of stream) {
    body += typeof chunk === 'string' ? chunk : decoder.decode(chunk);
  }
  return body;
}

/** Starts the sink. */
async function startSink(): Promise<Sink> {
  let target = ARTEFACTS;
  let received = 0;

  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async (): Promise<void> => {
      try {
        const body = await readBody(request);
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (request.method !== 'POST') {
          response.writeHead(405, { 'content-type': 'text/plain' });
          response.end('the sink accepts POSTs only\n');
          return;
        }
        if (url.pathname === '/corpus') {
          writeFileSync(join(target, 'corpus.json'), await formatJson(JSON.parse(body)), 'utf8');
          received += 1;
          response.writeHead(200, { 'content-type': 'text/plain' });
          response.end('ok\n');
          return;
        }
        const match = /^\/records\/([^/]+)$/.exec(url.pathname);
        if (match === null) {
          response.writeHead(404, { 'content-type': 'text/plain' });
          response.end('not found\n');
          return;
        }
        const id = decodeURIComponent(match[1] ?? '');
        if (!/^[A-Za-z0-9._-]+$/.test(id)) {
          response.writeHead(400, { 'content-type': 'text/plain' });
          response.end('bad metric id\n');
          return;
        }
        writeFileSync(
          join(target, 'raw', `${id}.json`),
          await formatJson(JSON.parse(body)),
          'utf8',
        );
        received += 1;
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('ok\n');
      } catch (error: unknown) {
        response.writeHead(500, { 'content-type': 'text/plain' });
        response.end(`sink error: ${String(error)}\n`);
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the benchmark sink could not be given an address');
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    get target() {
      return target;
    },
    set target(value: string) {
      target = value;
    },
    get received() {
      return received;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** Runs one test project and waits for it. */
async function runProject(
  project: { readonly name: string; readonly config: string },
  runDirectory: string,
  sink: Sink,
): Promise<void> {
  const logDirectory = join(runDirectory, 'logs');
  mkdirSync(logDirectory, { recursive: true });
  const logPath = join(logDirectory, `${project.name}.log`);

  say(`  → ${project.name} (${project.config})`);
  const started = Date.now();

  const child = spawn(process.execPath, [VITEST, 'run', '--config', project.config], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      JG_BENCH_DIR: runDirectory,
      JG_BENCH_SINK: sink.url,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const log = createWriteStream(logPath, { flags: 'w' });
  const tee = (chunk: Buffer): void => {
    log.write(chunk);
  };
  child.stdout.on('data', tee);
  child.stderr.on('data', tee);

  const code = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (value) => {
      resolve(value ?? -1);
    });
  });
  await new Promise<void>((resolve) => {
    log.end(resolve);
  });

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (code !== 0) {
    throw new Error(
      `the "${project.name}" project failed with exit code ${code}; see ${relativePath(REPO_ROOT, logPath)}`,
    );
  }
  say(`    done in ${seconds}s`);
}

/** Reads the raw samples of a run. */
function readRecords(runDirectory: string): readonly RawRecord[] {
  const rawDirectory = join(runDirectory, 'raw');
  if (!existsSync(rawDirectory)) {
    return [];
  }
  const records: RawRecord[] = [];
  for (const entry of readdirSync(rawDirectory).sort()) {
    if (!entry.endsWith('.json')) {
      continue;
    }
    const text = readFileSync(join(rawDirectory, entry), 'utf8');
    records.push(JSON.parse(text) as RawRecord);
  }
  return records;
}

/** Reads the corpus manifest of a run, if it published one. */
function readCorpus(runDirectory: string): CorpusManifest | undefined {
  const path = join(runDirectory, 'corpus.json');
  if (!existsSync(path)) {
    return undefined;
  }
  return JSON.parse(readFileSync(path, 'utf8')) as CorpusManifest;
}

/** A timestamp that is safe to use as a directory name. */
function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** Runs the harness once and collects everything it produced. */
async function runOnce(sink: Sink, index: number, only: readonly string[]): Promise<RunSummary> {
  const runId = index === 0 ? timestamp() : `${timestamp()}-${index + 1}`;
  const runDirectory = join(ARTEFACTS, runId);
  mkdirSync(join(runDirectory, 'raw'), { recursive: true });
  sink.target = runDirectory;

  say(`\nrun ${index + 1}: ${runId}`);
  const before = captureEnvironment(runId);
  for (const project of PROJECTS) {
    if (only.length > 0 && !only.includes(project.name)) {
      continue;
    }
    await runProject(project, runDirectory, sink);
  }
  const after = captureEnvironment(runId);

  const records = readRecords(runDirectory);
  const metrics = records.map((record) => summarise(record));
  metrics.sort((left, right) => left.id.localeCompare(right.id));

  say(`  ${metrics.length} metric(s) collected`);

  return {
    runId,
    directory: relativePath(REPO_ROOT, runDirectory),
    environment: after,
    metrics,
    corpus: readCorpus(runDirectory),
    sourceChangedDuringRun: before.source.fingerprint !== after.source.fingerprint,
  };
}

/** Compares two runs metric by metric. */
function spreadBetween(first: RunSummary, second: RunSummary): readonly SpreadEntry[] {
  const byId = new Map(first.metrics.map((metric) => [metric.id, metric]));
  const entries: SpreadEntry[] = [];
  for (const metric of second.metrics) {
    const other = byId.get(metric.id);
    if (other === undefined) {
      continue;
    }
    entries.push({
      id: metric.id,
      title: metric.title,
      unit: metric.unit,
      firstP50: other.p50,
      secondP50: metric.p50,
      relativeDifference: relativeDifference(other.p50, metric.p50),
      firstP95: other.p95,
      secondP95: metric.p95,
      relativeP95Difference: relativeDifference(other.p95, metric.p95),
    });
  }
  return entries;
}

/** The relative difference between two numbers, or `null`. */
function relativeDifference(first: number | null, second: number | null): number | null {
  if (first === null || second === null || !Number.isFinite(first) || !Number.isFinite(second)) {
    return null;
  }
  const base = Math.max(Math.abs(first), Math.abs(second));
  if (base === 0) {
    return null;
  }
  return (second - first) / base;
}

/** Writes the machine-readable summary. */
async function writeLatest(
  runs: readonly RunSummary[],
  spread: readonly SpreadEntry[],
): Promise<void> {
  const primary = runs[runs.length - 1];
  if (primary === undefined) {
    return;
  }
  const value = {
    generatedAt: new Date().toISOString(),
    command: DOCUMENTED_COMMAND,
    runId: primary.runId,
    runDirectory: primary.directory,
    environment: primary.environment,
    corpus: primary.corpus,
    metrics: primary.metrics,
    runs: runs.map((run) => ({
      runId: run.runId,
      directory: run.directory,
      capturedAt: run.environment.capturedAt,
      sourceFingerprint: run.environment.source.fingerprint,
      sourceChangedDuringRun: run.sourceChangedDuringRun,
      metricCount: run.metrics.length,
    })),
    spread,
  };
  mkdirSync(ARTEFACTS, { recursive: true });
  writeFileSync(join(ARTEFACTS, 'latest.json'), await formatJson(value), 'utf8');
}

/** The entry point. */
async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  mkdirSync(ARTEFACTS, { recursive: true });

  const sink = await startSink();
  say(`the benchmark sink is listening on ${sink.url}`);

  const runs: RunSummary[] = [];
  try {
    for (let index = 0; index < options.runs; index += 1) {
      runs.push(await runOnce(sink, index, options.only));
    }
  } finally {
    await sink.close();
  }

  const first = runs[0];
  const last = runs[runs.length - 1];
  const spread = first !== undefined && last !== undefined ? spreadBetween(first, last) : [];

  const report = renderBaseline(runs, spread, DOCUMENTED_COMMAND);
  writeFileSync(join(ARTEFACTS, 'BASELINE.md'), await formatMarkdown(report), 'utf8');
  await writeLatest(runs, spread);

  const primary = runs[runs.length - 1];
  if (primary === undefined) {
    throw new Error('the harness produced no run');
  }
  say('');
  say(`report:  ${join(ARTEFACTS, 'BASELINE.md')}`);
  say(`summary: ${join(ARTEFACTS, 'latest.json')}`);
  say(`samples: ${primary.directory}/raw/`);
  if (spread.length > 0) {
    const differences = spread
      .map((entry) => entry.relativeDifference)
      .filter((value): value is number => value !== null)
      .map((value) => Math.abs(value))
      .sort((left, right) => left - right);
    const median = differences[Math.floor(differences.length / 2)] ?? 0;
    say(`spread:  median p50 difference between the two runs: ${(median * 100).toFixed(1)}%`);
  } else {
    say('spread:  none — the harness ran only once');
  }
}

/** Runs the entry point and reports a failure the way a command should. */
main().catch((error: unknown) => {
  process.stderr.write(
    `the benchmark failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
