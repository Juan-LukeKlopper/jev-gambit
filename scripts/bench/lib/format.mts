/**
 * Formatting the artefacts.
 *
 * The repository formats its files with Prettier, and `pnpm format:check`
 * covers everything that is not in `.prettierignore` — which includes the
 * artefacts this harness writes. The artefacts are therefore formatted with
 * Prettier as well, so that running the benchmark never leaves the
 * repository failing its own format check.
 *
 * Prettier's output is a fixed point: formatting an already-formatted file
 * changes nothing. That is what makes this safe to do on generated output.
 *
 * If Prettier cannot be loaded at all, the artefacts are still written — with
 * `JSON.stringify(value, null, 2)`, which is correct JSON and is Prettier's
 * own output for most documents, but not for all of them.
 */

import { format } from 'prettier';

/** Formats a value as JSON, the way the repository formats its JSON. */
export async function formatJson(value: unknown): Promise<string> {
  const source = `${JSON.stringify(value)}\n`;
  try {
    return await format(source, { parser: 'json' });
  } catch {
    return `${JSON.stringify(value, null, 2)}\n`;
  }
}

/** Formats Markdown, the way the repository formats its Markdown. */
export async function formatMarkdown(source: string): Promise<string> {
  try {
    return await format(source, { parser: 'markdown', printWidth: 88, proseWrap: 'preserve' });
  } catch {
    return source;
  }
}
