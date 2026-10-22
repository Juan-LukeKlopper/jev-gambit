#!/usr/bin/env bash
#
# smoke-test.sh — is the deployed thing actually alive?
#
# Used by the release workflow after every deployment. It answers three
# questions, in order:
#
#   1. Does the deployment answer at all? (A fresh version can take a
#      moment to propagate; the first attempts are retried.)
#   2. Does the root serve the application rather than an error page?
#   3. Does the API answer without a server error?
#
# A release that fails these checks does not reach production: the smoke test
# is a gate, and a red gate fails the workflow.
#
# ENVIRONMENT
#   SMOKE_API_PATH      path probed for the API   (default: /api/health)
#   SMOKE_REQUIRE_HTML  1 = the root must serve an HTML document (default: 1)
#   SMOKE_RETRIES       attempts before giving up   (default: 10)
#   SMOKE_TIMEOUT       seconds to wait per attempt  (default: 30)
#
# USAGE
#   scripts/smoke-test.sh <base-url> [--retries N] [--timeout S]
#
# EXIT CODES
#   0  healthy
#   1  unhealthy
#   2  bad usage

set -euo pipefail

BASE_URL=""
RETRIES="${SMOKE_RETRIES:-10}"
TIMEOUT="${SMOKE_TIMEOUT:-30}"
API_PATH="${SMOKE_API_PATH:-/api/health}"
REQUIRE_HTML="${SMOKE_REQUIRE_HTML:-1}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --retries)
      RETRIES="${2:?--retries needs a value}"
      shift 2
      ;;
    --timeout)
      TIMEOUT="${2:?--timeout needs a value}"
      shift 2
      ;;
    --help | -h)
      sed -n '2,35p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    http://* | https://*)
      BASE_URL="$1"
      shift
      ;;
    *)
      echo "error: unexpected argument '$1'" >&2
      exit 2
      ;;
  esac
done

if [ -z "$BASE_URL" ]; then
  echo "error: a base URL is required, e.g. scripts/smoke-test.sh https://example.com" >&2
  exit 2
fi

BASE_URL="${BASE_URL%/}"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jevs-gambit-smoke.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT INT TERM

fail() {
  echo "SMOKE FAIL: $*" >&2
  exit 1
}

# ── 1. Does it answer at all? ───────────────────────────────────────────────

attempt=1
code="000"
while [ "$attempt" -le "$RETRIES" ]; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time "$TIMEOUT" "$BASE_URL/" 2> /dev/null)" || code="000"
  code="${code:-000}"
  if [ "$code" != "000" ]; then
    break
  fi
  echo "  attempt $attempt/$RETRIES: $BASE_URL did not answer yet"
  sleep 2
  attempt=$((attempt + 1))
done

[ "$code" != "000" ] || fail "$BASE_URL did not answer after $RETRIES attempts"

# ── 2. Does the root serve the application? ─────────────────────────────────

curl -s -D "$WORK_DIR/headers" -o "$WORK_DIR/body" --max-time "$TIMEOUT" "$BASE_URL/" 2> /dev/null \
  || fail "could not fetch $BASE_URL/"

root_code="$(awk 'NR==1 { print $2 }' "$WORK_DIR/headers")"
root_type="$(grep -i '^content-type:' "$WORK_DIR/headers" | head -n 1 | tr -d '\r' || true)"

case "$root_code" in
  '' | *[!0-9]*) fail "the root of $BASE_URL returned no usable status" ;;
esac

if [ "$root_code" -ge 500 ]; then
  fail "the root of $BASE_URL returned $root_code"
fi

echo "  root: HTTP ${root_code} ${root_type:-}"

case "$root_type" in
  *[Hh][Tt][Mm][Ll]*)
    if ! grep -qiE '<(!doctype html|html)' "$WORK_DIR/body"; then
      if [ "$REQUIRE_HTML" = "1" ]; then
        fail "the root of $BASE_URL claims to be HTML but does not contain a document"
      fi
      echo "  warning: the root is HTML but does not look like a document" >&2
    fi
    ;;
  *)
    if [ "$REQUIRE_HTML" = "1" ]; then
      fail "the root of $BASE_URL did not serve an HTML document (content-type: ${root_type:-none})"
    fi
    echo "  warning: the root is not HTML (content-type: ${root_type:-none})" >&2
    ;;
esac

# ── 3. Does the API answer without a server error? ──────────────────────────

api_code="$(curl -s -o /dev/null -w '%{http_code}' --max-time "$TIMEOUT" "$BASE_URL$API_PATH" 2> /dev/null)" || api_code="000"
api_code="${api_code:-000}"

if [ "$api_code" = "000" ]; then
  fail "$BASE_URL$API_PATH did not answer"
fi

case "$api_code" in
  '' | *[!0-9]*) fail "$BASE_URL$API_PATH returned no usable status" ;;
esac

if [ "$api_code" -ge 500 ]; then
  fail "$BASE_URL$API_PATH returned $api_code"
fi

# The API routes exist now, so a 404 means the deployment is not serving the
# API at all. It used to be tolerated because the routes had not been written
# yet; tolerating it now would make the release gate pass against a
# deployment with no working API.
if [ "$api_code" = "404" ]; then
  fail "$BASE_URL$API_PATH returned 404 — the deployment is not serving the API"
fi

if [ "$api_code" -lt 200 ] || [ "$api_code" -ge 300 ]; then
  fail "$BASE_URL$API_PATH returned $api_code — expected a 2xx"
fi

echo "  api:  HTTP $api_code at $API_PATH"

echo "SMOKE OK: $BASE_URL is healthy."
exit 0
