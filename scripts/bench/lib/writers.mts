/**
 * Where the raw samples go.
 *
 * The harness never writes to `/tmp`: on this machine `/tmp` is a RAM
 * tmpfs, so a large sample set would eat the host's memory and would not
 * survive a reboot. Every artefact goes under `artifacts/bench/<run id>/`.
 *
 * The samples are collected through a **sink**: the runner opens a small
 * HTTP server on the loopback interface and passes its address to the test
 * projects. Every scenario publishes its record to that address, and the
 * runner writes it into the run directory.
 *
 * The sink exists because the Workers runtime cannot write files at all:
 * `node:fs` in workerd refuses every write ("operation not permitted"), and
 * the environment of the isolate is not the host's environment. A scenario
 * that ran in the Workers runtime therefore has no way to put its samples on
 * disk, and the sink is the one way out that works in both runtimes.
 *
 * The runner creates the run directory before it starts the scenarios. A
 * scenario that finds neither a sink nor a run directory refuses to run
 * rather than inventing a place to write.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { CorpusManifest } from './corpus-manifest.mts';
import { formatJson } from './format.mts';
import type { RawRecord } from './measure.mts';

/** The environment variable that carries the run directory. */
export const RUN_DIR_VARIABLE = 'JG_BENCH_DIR';

/** The environment variable that carries the sink's address. */
export const SINK_VARIABLE = 'JG_BENCH_SINK';

/** The run directory, or an error if the harness was not started properly. */
export function runDir(): string {
  const value = process.env[RUN_DIR_VARIABLE];
  if (value === undefined || value.trim() === '') {
    throw new Error(
      `${RUN_DIR_VARIABLE} is not set: the benchmark scenarios must be started by scripts/bench/run.mts`,
    );
  }
  return value;
}

/** The directory the raw samples go in. */
export function rawDir(): string {
  return join(runDir(), 'raw');
}

/** Writes a value as pretty-printed JSON, creating the directory if needed. */
export async function writeJson(path: string, value: unknown): Promise<string> {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, await formatJson(value), 'utf8');
  return path;
}

/** Writes a file with arbitrary text. */
export function writeText(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return path;
}

/**
 * Publishes one metric's raw samples.
 *
 * The record goes to the sink when the runner provided one, and to the run
 * directory otherwise (which only works on Node — see the note at the top of
 * this file).
 */
export async function publishRecord(record: RawRecord): Promise<void> {
  const sink = process.env[SINK_VARIABLE];
  if (sink !== undefined && sink.trim() !== '') {
    const response = await fetch(
      `${sink.replace(/\/$/, '')}/records/${encodeURIComponent(record.id)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(record),
      },
    );
    if (!response.ok) {
      throw new Error(
        `the benchmark sink refused the record "${record.id}" with HTTP ${response.status}`,
      );
    }
    return;
  }

  await writeJson(join(rawDir(), `${record.id}.json`), record);
}

/**
 * Publishes the corpus manifest.
 *
 * The manifest is what makes a run auditable: it lists every position and
 * every line the scenarios measured, with the provenance of each. It is
 * written next to the samples, not inside them, because it describes the
 * inputs rather than a measurement.
 */
export async function publishCorpus(manifest: CorpusManifest): Promise<void> {
  const sink = process.env[SINK_VARIABLE];
  if (sink !== undefined && sink.trim() !== '') {
    const response = await fetch(`${sink.replace(/\/$/, '')}/corpus`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(manifest),
    });
    if (!response.ok) {
      throw new Error(`the benchmark sink refused the corpus with HTTP ${response.status}`);
    }
    return;
  }

  await writeJson(join(runDir(), 'corpus.json'), manifest);
}
