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
# When BYOK-only mode is enabled it also checks the release safety contract:
#
#   4. No billable provider may be configured, Jev must be advertised as a
#      BYOK option, the deterministic mock must be available, a request for
#      owner-paid play must be refused, and a non-billable mock game must be
#      creatable (proving STATE_SIGNING_KEY and the Durable Object bindings).
#      No billable provider is ever called.
#
# A release that fails these checks does not reach production: the smoke test
# is a gate, and a red gate fails the workflow.
#
# ENVIRONMENT
#   SMOKE_API_PATH            path probed for the API   (default: /api/health)
#   SMOKE_REQUIRE_HTML        1 = the root must serve an HTML document (default: 1)
#   SMOKE_REQUIRE_BYOK_ONLY   1 = run the BYOK-only release checks (default: 0)
#   SMOKE_RETRIES             attempts before giving up   (default: 10)
#   SMOKE_TIMEOUT             seconds to wait per attempt  (default: 30)
#
# USAGE
#   scripts/smoke-test.sh <base-url> [--byok-only] [--retries N] [--timeout S]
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
REQUIRE_BYOK_ONLY="${SMOKE_REQUIRE_BYOK_ONLY:-0}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --byok-only)
      REQUIRE_BYOK_ONLY=1
      shift
      ;;
    --retries)
      RETRIES="${2:?--retries needs a value}"
      shift 2
      ;;
    --timeout)
      TIMEOUT="${2:?--timeout needs a value}"
      shift 2
      ;;
    --help | -h)
      sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'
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

# ── 4. Optional BYOK-only release checks ────────────────────────────────────

if [ "$REQUIRE_BYOK_ONLY" = "1" ]; then
  # 4a. The provider catalogue must advertise BYOK + mock and no paid provider.
  providers_file="$WORK_DIR/providers.json"
  providers_code="$(curl -s -o "$providers_file" -w '%{http_code}' --max-time "$TIMEOUT" "$BASE_URL/api/providers" 2> /dev/null)" || providers_code="000"
  providers_code="${providers_code:-000}"
  case "$providers_code" in
    '' | *[!0-9]*) fail "$BASE_URL/api/providers returned no usable status" ;;
  esac
  if [ "$providers_code" -lt 200 ] || [ "$providers_code" -ge 300 ]; then
    fail "$BASE_URL/api/providers returned $providers_code — expected a 2xx"
  fi
  if ! node - "$providers_file" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
function fail(message) {
  console.error('  byok: ' + message);
  process.exit(1);
}
let data;
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  fail('providers response is not JSON: ' + error.message);
}
const providers = Array.isArray(data.providers) ? data.providers : [];
if (data.demoMode !== true) fail('demoMode is not true');
const billable = providers.filter((provider) => provider && provider.billable === true);
if (billable.length === 0) fail('no billable provider descriptors are advertised');
const configuredBillable = billable.filter((provider) => provider.configured === true);
if (configuredBillable.length > 0) {
  fail(
    'billable provider(s) are configured, so owner-paid play is enabled: ' +
      configuredBillable.map((provider) => provider.id).join(', '),
  );
}
const jev = providers.find((provider) => provider && provider.id === 'jev');
if (!jev) fail('the jev provider is not advertised');
if (jev.supportsByok !== true) fail('jev does not advertise BYOK support');
if (jev.configured !== false) fail('jev is configured with an owner credential');
const mock = providers.find((provider) => provider && provider.id === 'mock');
if (!mock) fail('the mock provider is not advertised');
if (mock.configured !== true) fail('the deterministic mock is not available');
if (mock.billable !== false) fail('the mock is advertised as billable');
const byok = providers.filter(
  (provider) => provider && provider.supportsByok === true && provider.configured === false,
);
if (byok.length === 0) fail('no BYOK-only provider is advertised');
NODE
  then
    fail "the deployment is not advertising the expected BYOK + mock configuration"
  fi

  # 4b. Owner-paid play must be refused before any provider call.
  refusal_file="$WORK_DIR/refusal.json"
  refusal_code="$(curl -s -o "$refusal_file" -w '%{http_code}' --max-time "$TIMEOUT" \
    -X POST "$BASE_URL/api/game" \
    -H 'Content-Type: application/json' \
    -H "Origin: $BASE_URL" \
    --data '{"provider":"jev","humanColor":"black"}' 2> /dev/null)" || refusal_code="000"
  refusal_code="${refusal_code:-000}"
  case "$refusal_code" in
    '' | *[!0-9]*) fail "$BASE_URL/api/game returned no usable status for the owner-paid refusal check" ;;
  esac
  if [ "$refusal_code" -lt 400 ]; then
    fail "$BASE_URL/api/game accepted an owner-paid game (HTTP $refusal_code)"
  fi
  if ! node - "$refusal_file" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
function fail(message) {
  console.error('  byok: ' + message);
  process.exit(1);
}
let data;
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  fail('refusal response is not JSON: ' + error.message);
}
if (data?.error?.code !== 'provider-not-configured') {
  fail('expected provider-not-configured, got ' + String(data?.error?.code));
}
NODE
  then
    fail "owner-paid play was not refused with provider-not-configured"
  fi

  # 4c. A non-billable mock game must be creatable; this proves STATE_SIGNING_KEY
  # and the GAME_STATE / limiter Durable Object bindings are working without
  # spending anything or contacting a provider.
  mock_file="$WORK_DIR/mock-game.json"
  mock_code="$(curl -s -o "$mock_file" -w '%{http_code}' --max-time "$TIMEOUT" \
    -X POST "$BASE_URL/api/game" \
    -H 'Content-Type: application/json' \
    -H "Origin: $BASE_URL" \
    --data '{"provider":"mock","humanColor":"white"}' 2> /dev/null)" || mock_code="000"
  mock_code="${mock_code:-000}"
  case "$mock_code" in
    '' | *[!0-9]*) fail "$BASE_URL/api/game returned no usable status for the mock game check" ;;
  esac
  if [ "$mock_code" -lt 200 ] || [ "$mock_code" -ge 300 ]; then
    fail "$BASE_URL/api/game could not create a mock game (HTTP $mock_code) — check STATE_SIGNING_KEY and the Durable Object migrations"
  fi
  if ! node - "$mock_file" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
function fail(message) {
  console.error('  byok: ' + message);
  process.exit(1);
}
let data;
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  fail('mock game response is not JSON: ' + error.message);
}
if (typeof data?.gameId !== 'string' || data.gameId.length === 0) fail('mock game has no gameId');
if (typeof data?.sessionToken !== 'string' || data.sessionToken.length === 0) {
  fail('mock game has no session token (is STATE_SIGNING_KEY configured?)');
}
if (data?.provider !== 'mock') fail('mock game was not created with the mock provider');
NODE
  then
    fail "the deployment could not create a healthy mock game"
  fi

  echo "  byok: BYOK + mock advertised, no billable provider configured, owner-paid play refused, mock game created"
fi

echo "SMOKE OK: $BASE_URL is healthy."
exit 0
