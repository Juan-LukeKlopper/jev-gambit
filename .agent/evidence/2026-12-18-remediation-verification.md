# 2026-12-18 - orchestration remediation and verification

**Recorded by:** orchestrator
**Date:** 2026-12-18
**Tree:** working tree on top of `6fae6fd2899fd382a6f782c0fc51346ec6209374`
(Phase 2 post-acceptance remediation; changes uncommitted at time of writing)

## What changed in this pass

- `scripts/e2e-server.sh`: passes a test-only `STATE_SIGNING_KEY` via
  `--var` (honours `E2E_STATE_SIGNING_KEY`; same default as
  `tests/e2e/start-server.ts`); readiness checks `/api/providers` as well as
  `/`.
- `scripts/dev.sh`: loads repo-root `.env` with wrangler `--env-file` when
  present, respects a configured `STATE_SIGNING_KEY`, and injects a clearly
  dev-only key on a fresh checkout so mock mode works without setup.
- `package.json`: root `pnpm dev` now runs `bash scripts/dev.sh` (it
  previously launched the worker on 8787 without a signing key).
- `.github/workflows/ci.yml`: Verify job 45→90 minutes; Playwright step
  15→60 minutes; the e2e server readiness wait checks `/api/providers` and
  fails early if the server exits.
- `.github/workflows/release.yml`: release artifact is now a complete
  installable workspace (root manifests/lockfile/tsconfig, workspace package
  sources/manifests, worker source/config, built web assets); verify,
  staging and production extract the verified artifact, install inside it,
  and run Wrangler from it. Commit-pinned artifact naming/checkout. BYOK-only
  deployment: only `STATE_SIGNING_KEY` is deployed via `--secrets-file`; no
  provider secret is read or passed; `SPONSORED_INFERENCE_ENABLED` never set.
- `scripts/smoke-test.sh`: added optional `--byok-only` /
  `SMOKE_REQUIRE_BYOK_ONLY=1` release gate: asserts no billable provider is
  configured, mock is configured/non-billable, Jev is offered as BYOK,
  owner-paid play is refused, and a mock game can be created. No billable
  call is made.
- `scripts/verify-clean-checkout.sh`: fixed `--reuse-deps` workspace
  node_modules copying and excludes local `.env`/`.dev.vars` from the copy.
- `tests/e2e/accessibility.spec.ts`: focus-visible test now reaches the play
  button with real keyboard Tab navigation instead of programmatic `.focus()`
  after a pointer click.
- `tests/e2e/responsive.spec.ts`: after a viewport change, wait for the board
  canvas to re-measure before clicking (prevents clicking stale square
  coordinates when the resize event has not been processed yet).
- `.agent/STATE.md`, `.agent/TASKS.json`, `README.md`,
  `jev_gambit_compendium.md`, both Phase 2 review packets, deployment docs,
  `.env.example`, `worker/src/env.ts`: reconciled stale facts; packets kept
  byte-identical; removed dead `ARENA_*` vars; `API_BASE_URL` →
  `VITE_API_BASE_URL`; rate-limit namespace `"1001"`; documented BYOK-only
  deployment and `STATE_SIGNING_KEY` GitHub environment secret; removed stale
  TBD placeholders/duplicate sections and corrected SEC-007/SEC-009 rows.

## Verification run (2026-12-18, orchestrator)

| Check                                                           | Outcome                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                             | pass                                                                                                                                                                                                                                                                                                                                                                                                     |
| `pnpm lint`                                                     | pass                                                                                                                                                                                                                                                                                                                                                                                                     |
| `pnpm typecheck`                                                | pass (all packages)                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm build`                                                    | pass - web bundle 1,596.65 kB / 434.15 kB gzip                                                                                                                                                                                                                                                                                                                                                           |
| `pnpm test:unit`                                                | 75 files, 1,177 passed                                                                                                                                                                                                                                                                                                                                                                                   |
| `pnpm test:integration`                                         | 9 files, 35 passed                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm test:security`                                            | 17 files, 64 passed                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm test:oracle`                                              | 1 file, 97 passed                                                                                                                                                                                                                                                                                                                                                                                        |
| `node scripts/check-env-parity.ts`                              | exit 0 - 23 contract vars, 24 `.env.example`, 28 documented, 4 bindings                                                                                                                                                                                                                                                                                                                                  |
| `bash scripts/check-no-secrets.sh`                              | 384 files scanned, no secrets                                                                                                                                                                                                                                                                                                                                                                            |
| `scripts/e2e-server.sh` local origin                            | `POST /api/game {"provider":"mock"}` → 200 after fix (was 500)                                                                                                                                                                                                                                                                                                                                           |
| `scripts/smoke-test.sh <local-origin>`                          | `SMOKE OK`                                                                                                                                                                                                                                                                                                                                                                                               |
| `scripts/smoke-test.sh <local-origin> --byok-only`              | `SMOKE OK` - BYOK + mock advertised, no billable provider configured, owner-paid play refused, mock game created                                                                                                                                                                                                                                                                                         |
| `pnpm dev` (root)                                               | web on 5173 + worker on 8788 ready; `/api/providers` 200; `POST /api/game` via Vite proxy 200                                                                                                                                                                                                                                                                                                            |
| Playwright `--project=chromium`                                 | **87 passed, 0 failed, 1 skipped** (88 tests) - green after focus-visible and responsive fixes; 14.3m on this host under heavy external CPU load (cleaner subagent run: 3.4m); skip is intentional fivefold-repetition deterministic-mock limitation                                                                                                                                                     |
| Playwright `--project=firefox tests/e2e/accessibility.spec.ts`  | 5 passed, 0 failed                                                                                                                                                                                                                                                                                                                                                                                       |
| Playwright `--project=webkit` accessibility                     | could not launch on this host (missing `gstreamer1.0-libav`); environment limitation, not a test/product failure                                                                                                                                                                                                                                                                                         |
| Live BYOK path (local Worker with **no** operator provider key) | `GET /api/providers`: jev/clef/openai `configured:false`, `byok:true`; mock configured; `demoMode:true`. `POST /api/game {provider:"jev"}` without credential → 503 `provider-not-configured`. With visitor credential `{provider:"jev", apiKey}` → 200; `POST /api/move e2e4` → 200; human `e4`, model `e5`, decision 1,488 ms, model `jev-1.14.0` (one billable call; credential not logged/persisted) |
| Live models endpoint                                            | `GET https://api.typesafe.ai/v1/models` → 200; returns `jev-latest` (release 2026-10-22) and `jev-preview` (release 2026-10-14)                                                                                                                                                                                                                                                                          |
| Release payload dry-run (subagent)                              | new self-contained payload dry-run `wrangler deploy --dry-run` exit 0; old payload failed to resolve `@jevs-gambit/contracts`                                                                                                                                                                                                                                                                            |

## Not done / remaining

- Full six-project Playwright matrix (chromium, firefox, webkit, mobile,
  mobile-small, tablet) has **not** been rerun; the historic log
  `artifacts/e2e-chromium.log` is 20 failed / 4 skipped / 328 passed (1.9h).
  WebKit needs the host library setup from AGENTLOG (or CI) before it can run
  here.
- Full live provider suite (`pnpm test:live`, up to six calls) was not rerun;
  one live BYOK decision through the Worker was verified on 2026-12-18.
  Clef and OpenAI remain contract-fixture verified only.
- No Cloudflare deployment has been made; `wrangler` is unauthenticated on this
  host. Release workflow is fixed structurally and dry-run verified but has not
  run on GitHub Actions.
- `jev_gambit_compendium-inventory.json` is still dated 2026-10-22 and stale
  (tree was dirty during reconciliation).
- Operator steps remain: add `STATE_SIGNING_KEY` to GitHub `staging` and
  `production` environments (in addition to `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`), set environment URL variables, add production
  required reviewers, add `Oracle` to required status checks. Keep all
  provider credentials unset and `SPONSORED_INFERENCE_ENABLED` off for the
  BYOK-only public site.
