/**
 * Environment parity: keeps the documentation honest.
 *
 * The list of environment variables in `docs/deployment/ENVIRONMENT.md` must
 * be the list the application actually understands. This script checks that
 * three times over:
 *
 *   worker/src/env.ts          the authoritative contract (the WorkerEnv
 *                              interface), including the Durable Object
 *                              binding, which is not an environment variable
 *   .env.example                the template a developer copies
 *   docs/deployment/ENVIRONMENT.md  the documentation
 *
 * Rules:
 *   * Every string variable in the Worker contract is in `.env.example`.
 *   * Every variable in `.env.example` is documented.
 *   * Every variable in the Worker contract - bindings included - is
 *     documented.
 *   * Nothing is documented that does not exist. Inventing a variable in the
 *     documentation is how a deployment ends up with a secret that is
 *     quietly ignored at runtime.
 *
 * USAGE
 *   node scripts/dependency-audit.ts   (see that file for the audit policy)
 *   node scripts/check-env-parity.ts   (this file)
 *
 * Requires Node 22.18 or newer (native TypeScript execution).
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');

const ENV_TS = join(REPO_ROOT, 'worker', 'src', 'env.ts');
const ENV_EXAMPLE = join(REPO_ROOT, '.env.example');
const ENVIRONMENT_DOC = join(REPO_ROOT, 'docs', 'deployment', 'ENVIRONMENT.md');

interface ContractEntry {
  readonly name: string;
  /** True for a platform binding rather than an environment variable. */
  readonly binding: boolean;
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Could not read ${path}: ${message}`);
    process.exit(2);
  }
}

/** Parses the `WorkerEnv` interface: the names and whether each is a binding. */
function parseWorkerContract(source: string): ContractEntry[] {
  const start = source.indexOf('export interface WorkerEnv {');
  if (start < 0) {
    console.error('worker/src/env.ts does not declare `export interface WorkerEnv`.');
    process.exit(2);
  }
  const end = source.indexOf('\n}', start);
  const body = source.slice(start, end < 0 ? undefined : end);

  const entries: ContractEntry[] = [];
  const member = /^\s{2}([A-Z][A-Z0-9_]*)\??:\s*([^;]+);/gm;
  let match = member.exec(body);
  while (match !== null) {
    const name = match[1];
    const type = (match[2] ?? '').trim();
    if (name !== undefined) {
      entries.push({ name, binding: type !== 'string' });
    }
    match = member.exec(body);
  }
  return entries;
}

/** Parses the variable names declared in `.env.example`. */
function parseExample(source: string): string[] {
  const names: string[] = [];
  const declaration = /^\s*#?\s*([A-Z][A-Z0-9_]*)=/gm;
  let match = declaration.exec(source);
  while (match !== null) {
    const name = match[1];
    if (name !== undefined) {
      names.push(name);
    }
    match = declaration.exec(source);
  }
  return names;
}

/** Parses the variable names documented in a Markdown table. */
function parseDocumented(source: string): string[] {
  const names: string[] = [];
  const row = /^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm;
  let match = row.exec(source);
  while (match !== null) {
    const name = match[1];
    if (name !== undefined) {
      names.push(name);
    }
    match = row.exec(source);
  }
  return names;
}

function main(): number {
  const contract = parseWorkerContract(read(ENV_TS));
  const example = parseExample(read(ENV_EXAMPLE));
  const documented = parseDocumented(read(ENVIRONMENT_DOC));

  const contractNames = new Set(contract.map((entry) => entry.name));
  const exampleNames = new Set(example);
  const documentedNames = new Set(documented);

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const entry of contract) {
    if (entry.binding) {
      continue;
    }
    if (!exampleNames.has(entry.name)) {
      errors.push(`${entry.name} is in the Worker contract but not in .env.example`);
    }
  }

  for (const name of exampleNames) {
    if (!documentedNames.has(name)) {
      errors.push(
        `${name} is in .env.example but not documented in docs/deployment/ENVIRONMENT.md`,
      );
    }
  }

  for (const entry of contract) {
    if (!documentedNames.has(entry.name)) {
      errors.push(
        `${entry.name} is in the Worker contract but not documented in docs/deployment/ENVIRONMENT.md`,
      );
    }
  }

  for (const name of documentedNames) {
    if (!contractNames.has(name) && !exampleNames.has(name)) {
      errors.push(
        `${name} is documented in docs/deployment/ENVIRONMENT.md but exists in neither worker/src/env.ts nor .env.example`,
      );
    }
  }

  const bindings = contract.filter((entry) => entry.binding);
  if (bindings.length > 0) {
    console.log(`Platform bindings: ${bindings.map((entry) => entry.name).join(', ')}`);
  }
  console.log(`Worker contract variables: ${contract.length - bindings.length}`);
  console.log(`.env.example variables:      ${exampleNames.size}`);
  console.log(`Documented variables:         ${documentedNames.size}`);

  for (const warning of warnings) {
    console.warn(`warning: ${warning}`);
  }

  if (errors.length > 0) {
    console.error('');
    for (const error of errors) {
      console.error(`error: ${error}`);
    }
    console.error('');
    console.error(`${errors.length} environment parity problem(s).`);
    return 1;
  }

  console.log('The environment documentation matches the application.');
  return 0;
}

process.exitCode = main();
