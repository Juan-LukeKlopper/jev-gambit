#!/usr/bin/env bash
#
# check-no-secrets.sh - a fast, dependency-free backstop against accidentally
# committed credentials.
#
# WHAT THIS IS
#   A grep with good manners. It looks for the handful of credential shapes
#   that actually turn up in pull requests: model provider keys, Cloudflare
#   tokens, bearer tokens, generic `api_key = "..."` assignments and private
#   keys. It runs in well under a second and needs nothing but a POSIX shell
#   and grep.
#
# WHAT THIS IS NOT
#   A replacement for a real scanner. It is a pattern matcher: it cannot tell
#   a live credential from a test fixture that looks like one, and it cannot
#   find a secret that does not look like a secret. The repository's CI also
#   runs Trivy's secret scanner (`.github/workflows/ci.yml`), which has a far
#   larger rule set and proper entropy checks. This script exists so that a
#   leak is caught in a second, locally, before it is ever pushed - and so
#   that the check still runs in a checkout with no toolchain installed.
#
# HOW IT DECIDES WHAT TO SCAN
#   It scans the files git knows about: everything tracked, plus every
#   untracked file that git does not ignore. That is exactly the set that
#   could end up in the repository - a file you are about to commit, or one
#   you have just created. Files that git ignores (a local `.env`, build
#   output, `node_modules`) are not scanned, because a developer's own
#   working secrets are not a finding. If git is unavailable the script
#   falls back to walking the tree and skipping the usual build and
#   dependency directories; it says so when it does.
#
#   The scan is by CONTENT, not by file name. Renaming a file to `notes.txt`
#   does not hide anything from it. The only name-based exclusions are the
#   obviously-fine ones: `.env.example`, `*.example`, `*.sample`, `*.template`
#   and lockfiles.
#
# EXIT CODES
#   0  nothing found
#   1  at least one finding (the file and line number are printed)
#   2  the script could not run (bad usage, or no files to scan)
#
# USAGE
#   scripts/check-no-secrets.sh [path ...]
#
#   With no arguments, the current repository is scanned.

set -euo pipefail

# ── Configuration ───────────────────────────────────────────────────────────

# Directories that never contain source worth scanning.
SKIP_DIRS=(
  node_modules
  .git
  dist
  build
  out
  coverage
  .wrangler
  .next
  .turbo
  playwright-report
  test-results
  blob-report
  .pnpm-store
)

# Files that are known to contain placeholder material only.
SKIP_FILE_PATTERNS=(
  '*.example'
  '*.sample'
  '*.template'
  '.env.example'
  '.env.sample'
  '.env.template'
  'pnpm-lock.yaml'
  'package-lock.json'
  'npm-shrinkwrap.json'
  'yarn.lock'
  'bun.lock'
  'bun.lockb'
  '*.pem.example'
)

# The patterns themselves. Each entry is "name|extended regular expression".
#
# The length thresholds are deliberate. A credential is long and random; a
# word in prose is not. `sk-...` in a comment must not be a finding, but
# `sk-` followed by forty characters of base62 must be. Every pattern is
# anchored on a shape that a human would recognise as a credential, and every
# one of them is written so that the pattern text itself (which lives in this
# file) cannot match it.
PATTERNS=(
  'openai-style-key|sk-[A-Za-z0-9_-]{24,}'
  'openai-project-key|sk-proj-[A-Za-z0-9_-]{24,}'
  'typesafe-key|ts_[A-Za-z0-9]{16,}'
  'github-token|gh[pousr]_[A-Za-z0-9]{20,}'
  'aws-access-key-id|AKIA[0-9A-Z]{16}'
  'google-api-key|AIza[0-9A-Za-z_-]{30,}'
  'bearer-token|Bearer[[:space:]]+[A-Za-z0-9._~+/=-]{32,}'
  'private-key-block|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  'cloudflare-api-token-assignment|cloudflare_api_token[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9_-]{40}'
  'generic-api-key-assignment|api[_-]?key[[:space:]]*[:=][[:space:]]*["'"'"'][^"'"'"']{16,}["'"'"']'
)

# Values that are obviously not credentials. A template value is not a leak,
# and a build that fails on a template is a build people learn to ignore.
PLACEHOLDER_RE='(example|sample|placeholder|changeme|change-me|replace[-_]?me|your[-_]|insert[-_]|dummy|fake|redacted|xxxx|\.\.\.|<[^>]*>|\$\{|\{\{)'

# ── Arguments ───────────────────────────────────────────────────────────────

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  sed -n '2,50p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

if [ "$#" -gt 0 ]; then
  ROOTS=("$@")
else
  ROOTS=(".")
fi

# The paths are resolved against the caller's working directory, not against
# the repository root: `scripts/check-no-secrets.sh packages/contracts` means
# what it says. The script deliberately does not change directory, so the
# relative paths in the report are the paths the caller used.

# ── Build the file list ─────────────────────────────────────────────────────

FILE_LIST="$(mktemp "${TMPDIR:-/tmp}/jevs-gambit-secret-scan.XXXXXX")"
MATCH_FILE="$(mktemp "${TMPDIR:-/tmp}/jevs-gambit-secret-match.XXXXXX")"
ERROR_FILE="$(mktemp "${TMPDIR:-/tmp}/jevs-gambit-secret-error.XXXXXX")"
trap 'rm -f "$FILE_LIST" "$MATCH_FILE" "$ERROR_FILE"' EXIT INT TERM

skip_dirs_group=()
for dir in "${SKIP_DIRS[@]}"; do
  if [ "${#skip_dirs_group[@]}" -gt 0 ]; then
    skip_dirs_group+=(-o)
  fi
  skip_dirs_group+=(-name "$dir")
done

use_git=0
if command -v git > /dev/null 2>&1 && git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  use_git=1
fi

: > "$FILE_LIST"

if [ "$use_git" -eq 1 ]; then
  # Tracked files, plus untracked files that git does not ignore: the set of
  # files that could be committed.
  git ls-files -z --cached --others --exclude-standard -- "${ROOTS[@]}" 2> /dev/null \
    | tr '\0' '\n' >> "$FILE_LIST" || true
else
  echo "note: git is not available; scanning the working tree instead of the tracked files." >&2
  find "${ROOTS[@]}" \( "${skip_dirs_group[@]}" \) -prune -o -type f -print 2> /dev/null \
    | sed 's|^\./||' >> "$FILE_LIST" || true
fi

# Apply the file-name exclusions. Everything else is decided by content.
: > "$FILE_LIST.filtered"
while IFS= read -r file; do
  [ -n "$file" ] || continue
  [ -f "$file" ] || continue
  skip=0
  base="$(basename -- "$file")"
  for pattern in "${SKIP_FILE_PATTERNS[@]}"; do
    # shellcheck disable=SC2254
    case "$base" in
      $pattern)
        skip=1
        break
        ;;
    esac
  done
  if [ "$skip" -eq 0 ]; then
    printf '%s\n' "$file" >> "$FILE_LIST.filtered"
  fi
done < "$FILE_LIST"
mv "$FILE_LIST.filtered" "$FILE_LIST"

file_count="$(wc -l < "$FILE_LIST" | tr -d ' ')"
if [ "$file_count" -eq 0 ]; then
  echo "error: there is nothing to scan." >&2
  exit 2
fi

# ── Scan ────────────────────────────────────────────────────────────────────

findings=0

report() {
  # report <file> <line> <pattern name>
  printf '%s:%s: %s (value redacted)\n' "$1" "$2" "$3" >&2
}

for entry in "${PATTERNS[@]}"; do
  name="${entry%%|*}"
  pattern="${entry#*|}"

  # `--` matters: a pattern that begins with a dash (the private-key block
  # does) would otherwise be parsed by grep as a command-line option, and
  # the match would be lost silently. Standard error is captured separately
  # so that a grep failure is reported instead of looking like "no match".
  : > "$MATCH_FILE"
  : > "$ERROR_FILE"
  tr '\n' '\0' < "$FILE_LIST" \
    | xargs -0 --no-run-if-empty grep -nIH -E -- "$pattern" \
      > "$MATCH_FILE" 2> "$ERROR_FILE" || true

  if [ -s "$ERROR_FILE" ]; then
    echo "error: the scan could not run the '$name' pattern:" >&2
    cat "$ERROR_FILE" >&2
    exit 2
  fi

  matches="$(cat "$MATCH_FILE")"

  if [ -z "$matches" ]; then
    continue
  fi

  while IFS= read -r match; do
    [ -n "$match" ] || continue
    file="${match%%:*}"
    rest="${match#*:}"
    line_number="${rest%%:*}"

    if [ "$name" = "generic-api-key-assignment" ] || [ "$name" = "cloudflare-api-token-assignment" ]; then
      # Ignore obvious placeholders: a template value is not a leak.
      if printf '%s' "$match" | grep -qiE "$PLACEHOLDER_RE"; then
        continue
      fi
    fi

    findings=$((findings + 1))
    report "$file" "$line_number" "$name"
  done <<< "$matches"
done

if [ "$findings" -gt 0 ]; then
  echo "" >&2
  echo "Found $findings potential secret(s) in $file_count scanned file(s)." >&2
  echo "If any of these are real, treat them as compromised: revoke and rotate them now." >&2
  echo "This is a backstop, not a real scanner - CI also runs Trivy's secret scanner." >&2
  exit 1
fi

echo "No secrets found in $file_count scanned file(s)."
exit 0
