/**
 * The dependency audit policy for Jev's Gambit.
 *
 * WHY THIS EXISTS
 *   `pnpm audit --audit-level=high` exits non-zero whenever it finds an
 *   advisory at or above the level - including advisories that no published
 *   version fixes. Wiring that straight into CI produces a build that is
 *   red, that nobody can make green, and that people learn to ignore. A
 *   gate that cannot be satisfied is worse than no gate.
 *
 * THE POLICY
 *   1. An advisory at `high` or `critical` that HAS a published fix fails
 *      the build. There is something to do about it, so it must be done.
 *   2. An advisory at `high` or `critical` with NO published fix is reported
 *      loudly, with the advisory id, the package and what would fix it, and
 *      it does not fail the build. It is tracked, not ignored.
 *   3. If the audit cannot run at all (the registry is unreachable, the
 *      report cannot be parsed), the script fails. A gate that could not be
 *      evaluated has not been passed.
 *
 * USAGE
 *   node scripts/dependency-audit.ts
 *
 *   The script is TypeScript and is run by Node's native type stripping,
 *   which needs Node 22.18 or newer.
 *
 * ENVIRONMENT
 *   AUDIT_ALLOW_REGISTRY_ERROR=1  downgrade "the audit could not run" to a
 *                                  warning. Off by default: a registry
 *                                  outage should not be able to wave a
 *                                  vulnerable dependency through.
 */

import { spawnSync } from 'node:child_process';

const AUDIT_LEVEL = 'high';
const BLOCKING_SEVERITIES = new Set(['high', 'critical']);

/** Advisory shapes that explicitly mean "there is no fix published". */
const NO_FIX_MARKERS = new Set(['', '<0.0.0', 'none', 'no patch available', 'unfixed', 'no_fix']);

interface Advisory {
  readonly id: string;
  readonly module: string;
  readonly severity: string;
  readonly title: string;
  readonly fixAvailable: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

/**
 * True when the registry says a fixed version exists.
 *
 * The npm v6 report shape uses `patched_versions` (a semver range, or a
 * marker such as `<0.0.0` meaning "nothing is patched"); the newer shape
 * uses `fixAvailable` (a boolean, or an object naming the fixed version).
 */
function hasPublishedFix(patched: unknown): boolean {
  if (typeof patched === 'boolean') {
    return patched;
  }
  if (typeof patched === 'string') {
    const trimmed = patched.trim().toLowerCase();
    return !NO_FIX_MARKERS.has(trimmed);
  }
  if (Array.isArray(patched)) {
    return patched.length > 0;
  }
  return isRecord(patched);
}

/** Extracts the advisories from either report shape pnpm may produce. */
function collectAdvisories(report: unknown): Advisory[] {
  const advisories: Advisory[] = [];
  if (!isRecord(report)) {
    return advisories;
  }

  const legacy = report.advisories;
  if (isRecord(legacy)) {
    for (const [id, entry] of Object.entries(legacy)) {
      if (!isRecord(entry)) {
        continue;
      }
      advisories.push({
        id,
        module: readString(entry, 'module_name') ?? readString(entry, 'module') ?? '(unknown)',
        severity: (readString(entry, 'severity') ?? 'unknown').toLowerCase(),
        title: readString(entry, 'title') ?? '',
        fixAvailable: hasPublishedFix(entry.patched_versions),
      });
    }
  }

  const modern = report.vulnerabilities;
  if (isRecord(modern)) {
    for (const [name, entry] of Object.entries(modern)) {
      if (!isRecord(entry)) {
        continue;
      }
      const via = readArray(entry.via).filter(isRecord);
      const severity = (readString(entry, 'severity') ?? 'unknown').toLowerCase();
      const fixAvailable = hasPublishedFix(entry.fixAvailable);
      if (via.length === 0) {
        advisories.push({ id: name, module: name, severity, title: '', fixAvailable });
        continue;
      }
      for (const item of via) {
        advisories.push({
          id: readString(item, 'source') ?? readString(item, 'url') ?? name,
          module: readString(item, 'name') ?? name,
          severity: (readString(item, 'severity') ?? severity).toLowerCase(),
          title: readString(item, 'title') ?? '',
          fixAvailable,
        });
      }
    }
  }

  return advisories;
}

/** Pulls the JSON document out of pnpm's stdout, if there is one. */
function extractJson(stdout: string): unknown {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(stdout.slice(start, end + 1));
    return parsed;
  } catch {
    return undefined;
  }
}

function main(): number {
  console.log(`Running: pnpm audit --audit-level=${AUDIT_LEVEL} --json`);

  const result = spawnSync('pnpm', ['audit', '--audit-level', AUDIT_LEVEL, '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) {
    console.error(`The audit could not be started: ${result.error.message}`);
    return 1;
  }

  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const report = extractJson(stdout);

  if (report === undefined) {
    console.error('The audit did not produce a report, so the gate could not be evaluated.');
    if (stderr.trim() !== '') {
      console.error(stderr.trim());
    }
    if (process.env.AUDIT_ALLOW_REGISTRY_ERROR === '1') {
      console.warn('AUDIT_ALLOW_REGISTRY_ERROR=1 is set, so this is a warning, not a failure.');
      return 0;
    }
    return 1;
  }

  const advisories = collectAdvisories(report);
  const blocking = advisories.filter((advisory) => BLOCKING_SEVERITIES.has(advisory.severity));
  const fixable = blocking.filter((advisory) => advisory.fixAvailable);
  const unfixable = blocking.filter((advisory) => !advisory.fixAvailable);

  if (blocking.length === 0) {
    console.log(`No ${AUDIT_LEVEL} or critical advisories.`);
    return 0;
  }

  console.log('');
  console.log(`${blocking.length} ${AUDIT_LEVEL}/critical advisory/advisories:`);
  for (const advisory of blocking) {
    const status = advisory.fixAvailable ? 'fix available' : 'NO PUBLISHED FIX';
    const title = advisory.title === '' ? '' : ` - ${advisory.title}`;
    console.log(`  ${advisory.module} (${advisory.severity}) [${advisory.id}] ${status}${title}`);
  }

  if (fixable.length > 0) {
    console.log('');
    console.log(`${fixable.length} of them have a published fix. This fails the build.`);
    console.log('Update the dependency (or pin an override) and re-run.');
    return 1;
  }

  console.log('');
  console.log(`None of them has a published fix, so the build is not failed. They are listed`);
  console.log('above so that they are tracked, not forgotten.');
  console.log(`(Unfixable advisories: ${unfixable.length}.)`);
  return 0;
}

process.exitCode = main();
