#!/usr/bin/env bash
#
# verify-clean-checkout.sh - the reproducibility check.
#
# WHAT IT DOES
#   Copies the repository into a throw-away sandbox (no `.git`, no
#   `node_modules`, no build output), and then runs, in that sandbox:
#
#       1. pnpm install --frozen-lockfile
#       2. pnpm build
#       3. pnpm test:unit
#       4. pnpm test:integration
#
#   It reports the exit code of every step and fails if any of them failed.
#   The point is to answer one question honestly: *does a fresh clone build
#   and pass, with nothing but the lockfile?* A green working tree that
#   depends on a stale `node_modules` or a hand-edited `dist/` is not
#   reproducible, and this is the script that proves it either way.
#
# SAFETY
#   Every step runs inside the sandbox, so the script never modifies a
#   tracked file in the repository. The sandbox is deleted on exit unless
#   `--keep` is given. The script is safe to run repeatedly; it leaves
#   nothing behind.
#
# EXIT CODES
#   0  every executed step succeeded
#   1  at least one step failed
#   2  the script could not run (bad usage, or the copy failed)
#
# USAGE
#   scripts/verify-clean-checkout.sh [options]
#
#     --dry-run        print the plan and the commands; run nothing
#     --reuse-deps     copy the existing node_modules into the sandbox instead
#                      of installing (faster; cannot be combined with install)
#     --skip-install   do not run the install step
#     --skip-build     do not run the build step
#     --skip-tests     do not run the test steps
#     --keep           keep the sandbox and print its path
#     --help           this text

set -euo pipefail

# ── Configuration ───────────────────────────────────────────────────────────

DRY_RUN=0
REUSE_DEPS=0
SKIP_INSTALL=0
SKIP_BUILD=0
SKIP_TESTS=0
KEEP=0

SANDBOX_PARENT="${SANDBOX_PARENT:-${TMPDIR:-/tmp}}"

# ── Arguments ───────────────────────────────────────────────────────────────

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    --reuse-deps)
      REUSE_DEPS=1
      ;;
    --skip-install)
      SKIP_INSTALL=1
      ;;
    --skip-build)
      SKIP_BUILD=1
      ;;
    --skip-tests)
      SKIP_TESTS=1
      ;;
    --keep)
      KEEP=1
      ;;
    --help | -h)
      sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "error: unknown option '$1' (try --help)" >&2
      exit 2
      ;;
  esac
  shift
done

if [ "$REUSE_DEPS" -eq 1 ] && [ "$SKIP_INSTALL" -eq 0 ]; then
  echo "error: --reuse-deps copies the existing node_modules; it cannot be combined" >&2
  echo "       with an install step. Pass --skip-install as well." >&2
  exit 2
fi

# ── Locate the repository root ──────────────────────────────────────────────

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"

cd "$REPO_ROOT"

if [ ! -f "pnpm-lock.yaml" ] || [ ! -f "package.json" ]; then
  echo "error: $REPO_ROOT does not look like the Jev's Gambit repository root" >&2
  exit 2
fi

# ── Sandbox ─────────────────────────────────────────────────────────────────

SANDBOX="$(mktemp -d "$SANDBOX_PARENT/jevs-gambit-clean-checkout.XXXXXX")"

# The trap handler is invoked by the shell, not by fall-through, which
# the static analyser cannot see.
# shellcheck disable=SC2317
cleanup() {
  if [ "$KEEP" -eq 1 ]; then
    echo "Sandbox kept at: $SANDBOX"
  else
    rm -rf "$SANDBOX"
  fi
}
trap cleanup EXIT INT TERM

echo "Repository: $REPO_ROOT"
echo "Sandbox:    $SANDBOX"

if [ "$DRY_RUN" -eq 1 ]; then
  echo ""
  echo "Dry run - the following would happen:"
  echo "  1. copy the tree into $SANDBOX (excluding .git, node_modules, dist, coverage, ...)"
  if [ "$SKIP_INSTALL" -eq 0 ]; then
    echo "  2. cd \$SANDBOX && pnpm install --frozen-lockfile"
  fi
  if [ "$SKIP_BUILD" -eq 0 ]; then
    echo "  3. cd \$SANDBOX && pnpm build"
  fi
  if [ "$SKIP_TESTS" -eq 0 ]; then
    echo "  4. cd \$SANDBOX && pnpm test:unit"
    echo "  5. cd \$SANDBOX && pnpm test:integration"
  fi
  exit 0
fi

# ── Copy the tree ───────────────────────────────────────────────────────────

echo "Copying the tree into the sandbox..."
tar -cf - \
  --exclude='./.git' \
  --exclude='./AGENTLOG.md' \
  --exclude='./.env' \
  --exclude='./.env.local' \
  --exclude='./.env.*.local' \
  --exclude='./worker/.dev.vars' \
  --exclude='./worker/.dev.vars.*' \
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='build' \
  --exclude='coverage' \
  --exclude='.wrangler' \
  --exclude='test-results' \
  --exclude='playwright-report' \
  --exclude='blob-report' \
  . | tar -xf - -C "$SANDBOX"

if [ "$REUSE_DEPS" -eq 1 ]; then
  echo "Copying node_modules into the sandbox (--reuse-deps)..."
  while IFS= read -r -d '' modules; do
    relative="${modules#"$REPO_ROOT"/}"
    mkdir -p "$SANDBOX/$(dirname "$relative")"
    cp -a "$modules" "$SANDBOX/$relative"
  done < <(find "$REPO_ROOT" -maxdepth 3 -type d -name node_modules -prune -print0)
fi

# ── Steps ───────────────────────────────────────────────────────────────────

declare -a STEP_NAMES=()
declare -a STEP_CODES=()

run_step() {
  local name="$1"
  shift
  echo ""
  echo "── $name ─────────────────────────────────────────────"
  set +e
  (
    cd "$SANDBOX"
    "$@"
  )
  local code=$?
  set -e
  STEP_NAMES+=("$name")
  STEP_CODES+=("$code")
  if [ "$code" -ne 0 ]; then
    echo "── $name: FAILED (exit $code) ──"
  else
    echo "── $name: ok ──"
  fi
  return 0
}

if [ "$SKIP_INSTALL" -eq 0 ]; then
  run_step "pnpm install --frozen-lockfile" pnpm install --frozen-lockfile
else
  echo "Skipping the install step."
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  run_step "pnpm build" pnpm build
else
  echo "Skipping the build step."
fi

if [ "$SKIP_TESTS" -eq 0 ]; then
  run_step "pnpm test:unit" pnpm test:unit
  run_step "pnpm test:integration" pnpm test:integration
else
  echo "Skipping the test steps."
fi

# ── Summary ─────────────────────────────────────────────────────────────────

echo ""
echo "Summary"
echo "───────"
failed=0
for index in "${!STEP_NAMES[@]}"; do
  name="${STEP_NAMES[$index]}"
  code="${STEP_CODES[$index]}"
  if [ "$code" -eq 0 ]; then
    printf '  %-34s exit %s  ok\n' "$name" "$code"
  else
    printf '  %-34s exit %s  FAILED\n' "$name" "$code"
    failed=$((failed + 1))
  fi
done

if [ "$failed" -gt 0 ]; then
  echo ""
  echo "$failed step(s) failed. A clean checkout is not reproducible."
  exit 1
fi

echo ""
echo "A clean checkout installs, builds and passes."
exit 0
