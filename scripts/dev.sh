#!/usr/bin/env bash
#
# dev.sh — run the whole application locally.
#
# Starts two processes and keeps them in the foreground:
#
#   * the Worker  — `wrangler dev` on http://127.0.0.1:8788
#   * the web app — `vite`            on http://127.0.0.1:5173
#
# The browser talks to the Vite dev server, and Vite proxies `/api` to the
# Worker, so the page is same-origin from the browser's point of view — the
# same shape as production, where one Worker serves both the static assets
# and the API.
#
# Port 8788 is deliberate: 8787 is the Wrangler default and is frequently
# already taken by another project on a developer machine.
#
# The Vite side of the proxy lives in `apps/web/vite.config.ts`, which this
# script does not own. It checks for it and tells you exactly what to add if
# it is missing, rather than letting the failure show up later as a mystery
# 404 from `/api`.
#
# USAGE
#   scripts/dev.sh [--worker-port N] [--web-port N]
#
#   Ctrl-C stops both processes.

set -euo pipefail

WORKER_PORT=8788
WEB_PORT=5173
HOST=127.0.0.1
READY_TIMEOUT="${READY_TIMEOUT:-90}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --worker-port)
      WORKER_PORT="${2:?--worker-port needs a value}"
      shift 2
      ;;
    --web-port)
      WEB_PORT="${2:?--web-port needs a value}"
      shift 2
      ;;
    --host)
      HOST="${2:?--host needs a value}"
      shift 2
      ;;
    --help | -h)
      sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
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

LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jevs-gambit-dev.XXXXXX")"
WORKER_LOG="$LOG_DIR/worker.log"
WEB_LOG="$LOG_DIR/web.log"

WORKER_PID=""
WEB_PID=""
TAIL_PIDS=""

# The trap handler is invoked by the shell, not by fall-through, which
# the static analyser cannot see.
# shellcheck disable=SC2317
cleanup() {
  trap - EXIT INT TERM
  for pid in $TAIL_PIDS; do
    kill "$pid" 2> /dev/null || true
  done
  for pid in "$WORKER_PID" "$WEB_PID"; do
    [ -n "$pid" ] || continue
    kill "$pid" 2> /dev/null || true
  done
  wait 2> /dev/null || true
  rm -rf "$LOG_DIR"
}
trap cleanup EXIT INT TERM

# ── Preflight ───────────────────────────────────────────────────────────────

if [ ! -d "apps/web" ]; then
  echo "error: apps/web is missing; are you in the repository root?" >&2
  exit 2
fi

if [ -f "apps/web/vite.config.ts" ] || [ -f "apps/web/vite.config.js" ]; then
  if ! grep -qE "proxy" apps/web/vite.config.ts apps/web/vite.config.js 2> /dev/null; then
    cat >&2 <<'EOF'
warning: apps/web/vite.config.ts does not configure a dev proxy.
         The browser will call /api on the Vite origin and get a 404.
         Add this to the `defineConfig` object in apps/web/vite.config.ts:

           server: {
             proxy: {
               '/api': { target: 'http://127.0.0.1:8788', changeOrigin: true },
             },
           },

EOF
  else
    # The proxy target has to be the port the worker is actually on.
    proxy_target="$(grep -ohE 'https?://[0-9a-zA-Z.]+:[0-9]+' apps/web/vite.config.ts apps/web/vite.config.js 2> /dev/null | head -n 1 || true)"
    worker_origin="http://${HOST}:${WORKER_PORT}"
    if [ -n "$proxy_target" ] && [ "$proxy_target" != "$worker_origin" ]; then
      cat >&2 <<EOF
warning: apps/web/vite.config.ts proxies /api to ${proxy_target}, but this
         script starts the worker on ${worker_origin}. Requests to /api will
         not reach the worker. Either start the worker on the port the config
         expects:

             scripts/dev.sh --worker-port <port>

         or make the config follow the worker, for example:

             const WORKER_DEV_ORIGIN =
               process.env.WORKER_DEV_ORIGIN ?? 'http://127.0.0.1:8788';

EOF
    fi
  fi
else
  cat >&2 <<'EOF'
warning: apps/web/vite.config.ts does not exist yet, so the /api proxy cannot
         be configured. The Vite dev server will not reach the Worker.

EOF
fi

# ── Start the Worker ───────────────────────────────────────────────────────

echo "Starting the Worker on http://${HOST}:${WORKER_PORT}…"
pnpm --filter @jevs-gambit/worker exec wrangler dev --port "$WORKER_PORT" --ip "$HOST" \
  > "$WORKER_LOG" 2>&1 &
WORKER_PID=$!

# ── Start the web app ───────────────────────────────────────────────────────

echo "Starting the web app on http://${HOST}:${WEB_PORT}…"
pnpm --filter @jevs-gambit/web exec vite --port "$WEB_PORT" --strictPort --host "$HOST" \
  > "$WEB_LOG" 2>&1 &
WEB_PID=$!

# ── Wait for both ───────────────────────────────────────────────────────────

http_code() {
  local code=""
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$1" 2> /dev/null)" || code=""
  printf '%s' "${code:-000}"
}

# A server that answers 500 is not ready: it is broken. Only a successful
# response counts as "the server is up".
is_healthy() {
  case "$1" in
    2?? | 3??) return 0 ;;
    *) return 1 ;;
  esac
}

wait_for() {
  local url="$1"
  local name="$2"
  local log="$3"
  local pid="$4"
  local waited=0
  local last_code="000"
  while [ "$waited" -lt "$READY_TIMEOUT" ]; do
    last_code="$(http_code "$url")"
    if is_healthy "$last_code"; then
      echo "  $name is answering at $url"
      return 0
    fi
    if ! kill -0 "$pid" 2> /dev/null; then
      echo "" >&2
      echo "error: $name exited before it became ready. Its output:" >&2
      tail -n 40 "$log" >&2
      return 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  echo "" >&2
  echo "error: $name did not answer with a successful status at $url within ${READY_TIMEOUT}s" >&2
  echo "       (last status: ${last_code}). Its output:" >&2
  tail -n 40 "$log" >&2
  return 1
}

wait_for "http://${HOST}:${WORKER_PORT}/" "the Worker" "$WORKER_LOG" "$WORKER_PID"
wait_for "http://${HOST}:${WEB_PORT}/" "the web app" "$WEB_LOG" "$WEB_PID"

# ── Report ──────────────────────────────────────────────────────────────────

cat <<EOF

────────────────────────────────────────────────────────────────
  Jev's Gambit is running.

    web app    http://${HOST}:${WEB_PORT}
    worker     http://${HOST}:${WORKER_PORT}
    api        http://${HOST}:${WEB_PORT}/api/…  (proxied to the worker)

  The web app is served by Vite; the API is the Worker. In production a
  single origin serves both, which is what scripts/e2e-server.sh emulates.

  Logs: $WORKER_LOG
        $WEB_LOG

  Ctrl-C stops both.
────────────────────────────────────────────────────────────────

EOF

# Stream the logs, prefixed, so the terminal stays useful.
tail -n 0 -F "$WORKER_LOG" 2> /dev/null | sed 's/^/[worker] /' &
TAIL_PIDS="$TAIL_PIDS $!"
tail -n 0 -F "$WEB_LOG" 2> /dev/null | sed 's/^/[web]    /' &
TAIL_PIDS="$TAIL_PIDS $!"

# Wait for either process to exit, then stop the other.
while kill -0 "$WORKER_PID" 2> /dev/null && kill -0 "$WEB_PID" 2> /dev/null; do
  sleep 1
done

echo ""
echo "A development server stopped. Its log:"
tail -n 30 "$WORKER_LOG" "$WEB_LOG" 2> /dev/null || true
exit 1
