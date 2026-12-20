#!/usr/bin/env bash
#
# e2e-server.sh - the single origin the end-to-end suite runs against.
#
# WHAT IT DOES
#   1. Builds the web app (`apps/web/dist`).
#   2. Starts `wrangler dev` with the worker's own `wrangler.jsonc`, which
#      serves the built static assets and the API from ONE origin, on ONE
#      port, exactly as production does. A test-only STATE_SIGNING_KEY
#      (override with E2E_STATE_SIGNING_KEY) lets the Worker create games.
#   3. Waits until both the page and the API answer before announcing readiness.
#
# WHY ONE ORIGIN
#   The application is designed around a same-origin API: the browser calls
#   `/api/...` on the origin that served the page. A test that runs the page
#   on one port and the API on another is testing a different application
#   than the one that ships. Playwright therefore runs against this server,
#   not against `scripts/dev.sh`.
#
# CONTRACT WITH playwright.config.ts
#   The Playwright configuration must not define its own `webServer`: this
#   script owns server startup. It must read the base URL from the
#   environment:
#
#       use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8799' }
#
#   CI starts this script in the background and waits for the readiness line
#   before running `pnpm test:e2e`.
#
# USAGE
#   scripts/e2e-server.sh [--port N] [--host H] [--no-build] [--timeout S]
#
#   Ctrl-C stops the server.

set -euo pipefail

PORT=8799
HOST=127.0.0.1
BUILD=1
READY_TIMEOUT=120

while [ "$#" -gt 0 ]; do
  case "$1" in
    --port)
      PORT="${2:?--port needs a value}"
      shift 2
      ;;
    --host)
      HOST="${2:?--host needs a value}"
      shift 2
      ;;
    --no-build)
      BUILD=0
      shift
      ;;
    --timeout)
      READY_TIMEOUT="${2:?--timeout needs a value}"
      shift 2
      ;;
    --help | -h)
      sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "error: unknown option '$1'" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

if [ ! -f "worker/wrangler.jsonc" ]; then
  echo "error: worker/wrangler.jsonc is missing; are you in the repository root?" >&2
  exit 2
fi

ORIGIN="http://${HOST}:${PORT}"

# A test-only session-signing key. The Worker refuses to mint session tokens
# without a key of at least 32 characters. This constant is not a credential
# and is the same value tests/e2e/start-server.ts uses; override it with
# E2E_STATE_SIGNING_KEY to run the suite with a different test value.
STATE_SIGNING_KEY="${E2E_STATE_SIGNING_KEY:-d701e8128c8a8ca5271517b8e284d5227d59346b55366822070c052aedd31522}"

# The Worker configuration to serve. The override exists so that the script
# can be exercised against a different configuration (a test harness, a
# scratch Worker) without editing the repository's own.
WRANGLER_CONFIG="${E2E_WRANGLER_CONFIG:-worker/wrangler.jsonc}"
if [ ! -f "$WRANGLER_CONFIG" ]; then
  echo "error: $WRANGLER_CONFIG is missing; are you in the repository root?" >&2
  exit 2
fi
WRANGLER_CONFIG="$(CDPATH='' cd -- "$(dirname -- "$WRANGLER_CONFIG")" && pwd)/$(basename -- "$WRANGLER_CONFIG")"

# ── Build the web app ───────────────────────────────────────────────────────

if [ "$BUILD" -eq 1 ]; then
  echo "Building the web app..."
  pnpm --filter @jevs-gambit/web build
else
  echo "Skipping the web build (--no-build)."
fi

if [ ! -f "apps/web/dist/index.html" ]; then
  echo "error: apps/web/dist/index.html is missing; the web app did not build." >&2
  exit 1
fi

# ── Start the single origin ────────────────────────────────────────────────

LOG_FILE="$(mktemp "${TMPDIR:-/tmp}/jevs-gambit-e2e-server.XXXXXX.log")"
STATE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jevs-gambit-e2e-state.XXXXXX")"
SERVER_PID=""

# The trap handler is invoked by the shell, not by fall-through, which
# the static analyser cannot see.
# shellcheck disable=SC2317
cleanup() {
  trap - EXIT INT TERM
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2> /dev/null || true
    wait "$SERVER_PID" 2> /dev/null || true
  fi
  rm -f "$LOG_FILE"
  rm -rf "$STATE_DIR"
}
trap cleanup EXIT INT TERM

echo "Starting the single origin on ${ORIGIN}..."
pnpm --filter @jevs-gambit/worker exec wrangler dev \
  --config "$WRANGLER_CONFIG" --port "$PORT" --ip "$HOST" \
  --persist-to "$STATE_DIR" \
  --var "STATE_SIGNING_KEY:${STATE_SIGNING_KEY}" \
  > "$LOG_FILE" 2>&1 &
SERVER_PID=$!

# ── Wait until the origin answers ───────────────────────────────────────────

http_code() {
  local code=""
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$1" 2> /dev/null)" || code=""
  printf '%s' "${code:-000}"
}

# A server that answers 500 is not ready: it is broken. Only a successful
# response counts as "the origin is up".
is_healthy() {
  case "$1" in
    2?? | 3??) return 0 ;;
    *) return 1 ;;
  esac
}

waited=0
ready=0
last_page_code="000"
last_api_code="000"
while [ "$waited" -lt "$READY_TIMEOUT" ]; do
  last_page_code="$(http_code "$ORIGIN/")"
  last_api_code="$(http_code "$ORIGIN/api/providers")"
  if is_healthy "$last_page_code" && is_healthy "$last_api_code"; then
    ready=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2> /dev/null; then
    echo "" >&2
    echo "error: the server exited before it became ready. Its output:" >&2
    tail -n 40 "$LOG_FILE" >&2
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done

if [ "$ready" -ne 1 ]; then
  echo "" >&2
  echo "error: ${ORIGIN} was not ready within ${READY_TIMEOUT}s" >&2
  echo "       (last / status: ${last_page_code}, last /api/providers status: ${last_api_code}). Its output:" >&2
  tail -n 40 "$LOG_FILE" >&2
  exit 1
fi

cat <<EOF

────────────────────────────────────────────────────────────────
  E2E server ready.

    origin        ${ORIGIN}
    page          ${ORIGIN}/
    api           ${ORIGIN}/api/...

  E2E_BASE_URL=${ORIGIN}

  The static assets and the API are served from this one origin, as they
  are in production. Server log: ${LOG_FILE}

  Ctrl-C stops the server.
────────────────────────────────────────────────────────────────

EOF

# Keep serving until interrupted.
while kill -0 "$SERVER_PID" 2> /dev/null; do
  sleep 1
done

echo ""
echo "The e2e server stopped. Its output:"
tail -n 40 "$LOG_FILE" || true
exit 1
