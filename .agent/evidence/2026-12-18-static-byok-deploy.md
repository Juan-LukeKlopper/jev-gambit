# Static BYOK public deployment - 2026-12-18

This pass added a browser-only BYOK build and deployed it as the public demo
at **<https://jev-gambit.juan-luke.com>**. The Worker API, Durable Objects,
owner credentials and DNS changes were not part of this deployment.

## What changed

- **Shared API interface** - `apps/web/src/api/gambit-api.ts` defines
  `GambitApi` with a `mode` of `'server'` or `'static'`. `ApiClient`
  implements it for the Worker build; the app controller now depends on the
  interface.
- **Browser-only game API** - `apps/web/src/api/static-api.ts` (`StaticGambitApi`)
  runs legal-move generation, game state, branches, resignation, terminal
  status, local session tokens, deterministic mock and Jev decisions in the
  page using `packages/chess-core`. It offers only Jev (`configured: false`,
  `billable: true`, BYOK) and the free mock (`configured: true`, non-billable),
  with `demoMode: true`.
- **Ported prompt/mock/validation logic** -
  - `apps/web/src/static/prompt.ts` mirrors the Worker's structured state,
    per-move criteria, deterministic option order and style instructions.
  - `apps/web/src/static/mock.ts` mirrors the Worker's deterministic mock
    selection and distribution.
  - `apps/web/src/static/decision.ts` turns a validated choice into the
    decision summary/alternatives and fails closed on an unknown move id.
  - `apps/web/src/static/jev-client.ts` builds the TypeSafe System One request,
    parses/validates the documented response fields, filters probabilities to
    offered candidates, bounds response size, enforces a timeout and maps
    failures to safe `ApiError` messages without echoing the key or provider
    body. Requests go to same-origin `/api/jev` with the visitor's key only in
    the `Authorization` header.
- **Memory-only static mode** - `apps/web/src/main.ts` selects static mode with
  `VITE_GAMBIT_MODE=static`, adds the `static-byok` body class; `app.ts` skips
  restore/persistence in static mode; CSS hides the Worker "keep me signed in"
  option. No game or credential is written to localStorage/sessionStorage.
- **Idempotency** - static moves and branches cache in-flight/completed
  responses per `(gameId, branchId, idempotencyKey)`, replay identical
  requests, refuse mismatched payloads with 409 and clear failed records so a
  retry can succeed. Tested in `apps/web/src/api/static-api.test.ts`.
- **Static development/build scripts** - `pnpm build:static`,
  `pnpm dev:web:static`; Vite dev proxy for `/api/jev` strips `Origin`,
  `Referer` and `Cookie` and targets TypeSafe directly. A CI step builds the
  static bundle after the Worker E2E run.
- **Nginx template + docs** - `deploy/nginx/jev-gambit.conf.example` is the
  additive server block: HTTP→HTTPS redirect, static root, security headers
  matching `apps/web/public/_headers`, `/_headers` denied, content-hashed
  assets cached, and exact `POST /api/jev` relay with no access log, only
  `Authorization`/`Content-Type`/`Accept` forwarded, client headers such as
  `Origin` dropped, upstream TLS verified and query stripped.
  `docs/deployment/STATIC_BYOK.md` documents the build, deployment and
  verification checklist; `docs/deployment/README.md`, `README.md` updated.
- **Tests** - added five unit test files (73 new tests): static API/mock/Jev
  flow, idempotency, prompt parity, decision summaries and Jev client
  parsing/error/timeout/size handling.

## Verification (2026-12-18)

| Gate                                                 | Result                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check` / `pnpm lint` / `pnpm typecheck` | pass                                                                                                                                                                                                                                                                                                    |
| `pnpm test`                                          | **1,544 passed** / 112 files - unit **1,338** (84 files), integration **44** (10), security **65** (17), oracle **97** (1)                                                                                                                                                                              |
| `pnpm test:coverage`                                 | **1,447 passed** / 111 files - **93.81% statements / 94.02% lines**, thresholds met                                                                                                                                                                                                                     |
| `pnpm build`                                         | pass - server bundle 1,615.06 kB / 440.04 kB gzip                                                                                                                                                                                                                                                       |
| `pnpm build:static`                                  | pass - static bundle **1,628.15 kB / 443.83 kB gzip**, no server secret names in bundle                                                                                                                                                                                                                 |
| `pnpm check:byok`                                    | pass                                                                                                                                                                                                                                                                                                    |
| `node scripts/check-env-parity.ts`                   | pass - 23 Worker variables, 24 `.env.example`, 28 documented                                                                                                                                                                                                                                            |
| `bash scripts/check-no-secrets.sh`                   | pass - 415 scanned files, 0 findings                                                                                                                                                                                                                                                                    |
| Local static browser check                           | mock `1.e4a5`, 19 alternatives, branch + return mainline, resign win screen, 3 same-origin requests, 0 console/page errors, empty storage, reload to fresh landing                                                                                                                                      |
| Local static live Jev check                          | real visitor key via local Vite relay: 1 POST `/api/jev` → 200, `e4` → `d5` by `jev-1.14.0` in 383 ms, 19 alternatives, 0 errors, key not in storage/URL/DOM (owner key only in local gitignored `.env`)                                                                                                |
| Public HTTP/HTTPS                                    | port 80 → 301 HTTPS; `https://jev-gambit.juan-luke.com/` → 200 HTML; CSP/HSTS/nosniff/frame/referrer/COOP/CORP/Permissions-Policy present on page, asset and relay responses; `/_headers` → 404; `/assets/*` → 200 with 1y cache                                                                        |
| Public relay                                         | `GET /api/jev` → 405; `OPTIONS /api/jev` → 405; dummy-key `POST /api/jev` with extra `Origin`/`Cookie`/`Referer` → TypeSafe `401 authentication_error`; nginx access-log hits for `/api/jev` = **0**; dummy key in logs = **0**                                                                         |
| Public browser - mock                                | options exactly `byok:jev` + `sponsored:mock`; keep-signed-in hidden; mock `1.e4a5`; 19 alternatives; branch (`1.e4a6`); return mainline; resignation dialog/win screen; only 3 same-origin page requests; 0 console/page errors; localStorage/sessionStorage empty; reload returns fresh landing       |
| Public browser - BYOK dummy key                      | key field clears on submit ("held in this tab's memory"); one same-origin `POST /api/jev` carrying `Bearer <dummy>` → 401; UI shows "Jev API refused the key"; no move committed; key absent from localStorage/sessionStorage/URL/DOM/console; no CSP violations; reload clears key and returns landing |
| Public browser - mobile 390×844                      | mock game `1.e4a5`, 0 console/page errors                                                                                                                                                                                                                                                               |
| Existing server sites                                | apex site and other apps on the host remained HTTP 200; no existing nginx site block or DNS record was edited                                                                                                                                                                                           |
| Deployed artifact                                    | public page references `assets/index-CulCnsQB.js`, matching the final local `pnpm build:static` output                                                                                                                                                                                                  |

## Still open

- Full six-project Playwright matrix in CI (Chromium green; Firefox
  accessibility 11/11; mobile/mobile-small/tablet 57/57; WebKit needs
  `gstreamer1.0-libav` on this host).
- Cloudflare Worker deployment remains optional and undeployed (`wrangler`
  unauthenticated; release workflow guarded/dry-run verified).
- Full `pnpm test:live` suite was not rerun; local live Jev checks used the
  owner key only on the laptop through local Worker/Vite paths.
