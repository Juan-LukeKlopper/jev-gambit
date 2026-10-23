/**
 * The environment a benchmark was measured in.
 *
 * A number without an environment is not a baseline: the same code is fast
 * on one machine and slow on another, and the reader cannot tell which one
 * produced the number. The environment is therefore captured before the
 * first sample is taken and stored with the results.
 *
 * What is recorded: the CPU model and how many of them there are, the total
 * memory, the Node version, the operating system, the exact Git commit, and
 * whether the working tree was dirty (it usually is, during development,
 * and that matters when two runs are compared).
 *
 * The environment also carries a **source fingerprint**: a hash of the
 * sources the benchmark actually exercises. The commit alone is not enough
 * when the tree is dirty, and the fingerprint is what says whether two runs
 * were measured against the same code.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The machine and the build the samples were taken on. */
export interface Environment {
  /** When the run started, in ISO 8601. */
  readonly capturedAt: string;
  /** The identifier of the run. */
  readonly runId: string;
  /** The host name (not the address): enough to tell machines apart. */
  readonly hostname: string;
  readonly os: {
    readonly platform: string;
    readonly release: string;
    readonly arch: string;
  };
  readonly cpu: {
    readonly model: string;
    readonly logicalCores: number;
    readonly speedMHz: number;
  };
  readonly memory: {
    readonly totalBytes: number;
    readonly totalGiB: number;
  };
  readonly node: {
    readonly version: string;
    readonly v8: string;
    readonly arch: string;
    readonly platform: string;
  };
  readonly git: {
    readonly sha: string;
    readonly shortSha: string;
    readonly branch: string;
    /** True when the working tree had uncommitted changes. */
    readonly dirty: boolean;
    /** How many files were changed, when the tree was dirty. */
    readonly changedFiles: number;
  };
  /**
   * The sources the benchmark exercises.
   *
   * The fingerprint is a hash of the contents of every file under the
   * measured directories. Two runs with the same fingerprint were measured
   * against the same code, whatever the commit says.
   */
  readonly source: {
    /** The hash of the measured sources. */
    readonly fingerprint: string;
    /** How many files were hashed. */
    readonly files: number;
    /** The directories that were hashed. */
    readonly roots: readonly string[];
  };
  /** The load average at the start of the run. */
  readonly loadAverage: readonly number[];
}

/** The repository root, derived from this file's location. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');

/**
 * The directories whose contents the benchmark's numbers depend on.
 *
 * These are the rules layer, the contract the rules layer speaks and the
 * server that uses them: a change to any of them can change a number.
 */
export const MEASURED_SOURCE_ROOTS: readonly string[] = [
  'packages/chess-core/src',
  'packages/contracts/src',
  'worker/src',
];

/** Runs a git command and returns its trimmed output, or `undefined`. */
function git(args: readonly string[]): string | undefined {
  try {
    return execFileSync('git', [...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

/** The CPU model, as the kernel reports it. */
function cpuModel(): string {
  try {
    const info = readFileSync('/proc/cpuinfo', 'utf8');
    for (const line of info.split('\n')) {
      if (line.startsWith('model name')) {
        const value = line.slice(line.indexOf(':') + 1).trim();
        if (value.length > 0) {
          return value;
        }
      }
    }
  } catch {
    // Not Linux, or /proc is not readable: fall through.
  }
  const processors = cpus();
  return processors[0]?.model ?? 'unknown';
}

/** Every file under a directory, recursively, sorted. */
function filesUnder(root: string): readonly string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      const path = join(directory, entry);
      try {
        if (statSync(path).isDirectory()) {
          walk(path);
        } else {
          found.push(path);
        }
      } catch {
        // A file that vanished between the listing and the stat: skip it.
      }
    }
  };
  walk(root);
  return found;
}

/**
 * A hash of the sources the benchmark exercises.
 *
 * The hash covers the path of every file as well as its contents, so a
 * rename is a change. The files are visited in a fixed order, so the hash
 * does not depend on the order the filesystem happens to list them in.
 */
export function sourceFingerprint(): { fingerprint: string; files: number } {
  const hash = createHash('sha1');
  let count = 0;
  for (const root of MEASURED_SOURCE_ROOTS) {
    for (const path of filesUnder(join(REPO_ROOT, root))) {
      hash.update(relative(REPO_ROOT, path));
      hash.update('\0');
      try {
        hash.update(readFileSync(path));
      } catch {
        hash.update('<unreadable>');
      }
      hash.update('\0');
      count += 1;
    }
  }
  return { fingerprint: hash.digest('hex'), files: count };
}

/** Captures the environment. */
export function captureEnvironment(runId: string): Environment {
  const processors = cpus();
  const memoryBytes = totalmem();
  const sha = git(['rev-parse', 'HEAD']) ?? 'unknown';
  const status = git(['status', '--porcelain']) ?? '';
  const source = sourceFingerprint();

  return {
    capturedAt: new Date().toISOString(),
    runId,
    hostname: hostname(),
    os: {
      platform: platform(),
      release: release(),
      arch: arch(),
    },
    cpu: {
      model: cpuModel(),
      logicalCores: processors.length,
      speedMHz: processors[0]?.speed ?? 0,
    },
    memory: {
      totalBytes: memoryBytes,
      totalGiB: Math.round((memoryBytes / 1024 ** 3) * 100) / 100,
    },
    node: {
      version: process.versions.node,
      v8: process.versions.v8,
      arch: process.arch,
      platform: process.platform,
    },
    git: {
      sha,
      shortSha: sha.slice(0, 12),
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'unknown',
      dirty: status.length > 0,
      changedFiles: status.length === 0 ? 0 : status.split('\n').length,
    },
    source: {
      fingerprint: source.fingerprint,
      files: source.files,
      roots: MEASURED_SOURCE_ROOTS,
    },
    loadAverage: loadavg().map((value) => Math.round(value * 100) / 100),
  };
}

/** The host name, read without pulling in a dependency. */
function hostname(): string {
  try {
    const info = readFileSync('/proc/sys/kernel/hostname', 'utf8').trim();
    return info.length > 0 ? info : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The path of a file inside the repository. */
export function repoPath(...parts: readonly string[]): string {
  return join(REPO_ROOT, ...parts);
}
