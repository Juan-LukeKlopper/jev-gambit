#!/usr/bin/env bash
#
# compile_compendium.sh — build the Jev's Gambit compendium dump.
#
# The dump is the concatenation of every project text file: the decisions, the
# contracts, the plans, the reviews, the agent log, the source of the tools and
# the application itself. It is the thing you actually read — grep it, diff it,
# read it offline — with each file behind a header carrying its own SHA-256,
# size and modification date, so a stale dump is checkable rather than merely
# suspicious.
#
# What is deliberately NOT in it:
#
#   - the secret-bearing `.env`. It is never tracked by git and never appears
#     here. Only `.env.example`, which contains placeholder names, is included.
#   - regenerable test artifacts: coverage reports, Playwright reports and
#     build output. They are outputs of the suite, not project content, and
#     their digests would churn on every run.
#   - dependency trees, the git object store and the Workers local state.
#   - the compendium's own three files, so the dump never contains a copy of
#     itself.
#   - AGENTLOG.md. The host's agent-log convention is that this file is never
#     committed — it is a working trail, not project content — and inlining it
#     here would commit it by another route. It lives at the project root and
#     is read directly.
#
# Usage:  tools/compile_compendium.sh [output-path]
#
# The file list comes from `git ls-files`, so the dump covers exactly what is
# committed. A file that is not tracked is not project content yet.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT="${1:-$ROOT/jev_gambit_compendium-dump.txt}"

cd "$ROOT"

# Files to exclude even when they are tracked.
EXCLUDE_RE='(^|/)(coverage|test-results|playwright-report|dist|build|node_modules|\.wrangler|\.git)/'
EXCLUDE_RE="$EXCLUDE_RE|^jev_gambit_compendium(-dump\.txt|-inventory\.json|\.md)$"
# AGENTLOG.md is untracked by convention; listed here so the exclusion is
# explicit rather than an accident of what happens to be tracked.
EXCLUDE_RE="$EXCLUDE_RE|^AGENTLOG\.md$"

mapfile -t FILES < <(
  git ls-files \
    | grep -vE "$EXCLUDE_RE" \
    | while IFS= read -r file; do
        # Skip anything that is not valid UTF-8 text: a binary file inlined
        # into the dump would make it unreadable and is not content anyway.
        # --brief suppresses the filename prefix, so the output is the bare
        # encoding name.
        if [ -f "$file" ] && file --mime-encoding --brief "$file" 2>/dev/null \
             | grep -qxE '(utf-8|us-ascii)'; then
          printf '%s\n' "$file"
        fi
      done
)

{
  printf 'Jev'"'"'s Gambit — compendium dump\n'
  printf 'generated %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'repository %s\n' "$ROOT"
  printf 'commit %s\n' "$(git rev-parse HEAD)"
  printf 'files %s\n' "${#FILES[@]}"
  printf '\n'
  printf 'Each file below is preceded by a header carrying its path, SHA-256,\n'
  printf 'byte size and modification date. The digest is of the file as it stood\n'
  printf 'when this dump was built; compare it against the file to detect drift.\n'
  printf '\n'
  printf -- '--------------------------------------------------------------------------------\n'

  for file in "${FILES[@]}"; do
    [ -n "$file" ] || continue
    digest="$(sha256sum "$file" | cut -d' ' -f1)"
    size="$(wc -c < "$file" | tr -d ' ')"
    modified="$(date -u -r "$file" +%Y-%m-%d)"
    printf '\n===== BEGIN %s =====\n' "$file"
    printf 'sha256 %s\n' "$digest"
    printf 'bytes %s\n' "$size"
    printf 'modified %s\n' "$modified"
    printf -- '--------------------------------------------------------------------------------\n'
    cat "$file"
    printf '\n===== END %s =====\n' "$file"
  done
} > "$OUTPUT"

printf 'wrote %s (%s files, %s bytes)\n' \
  "$OUTPUT" "${#FILES[@]}" "$(wc -c < "$OUTPUT" | tr -d ' ')"
