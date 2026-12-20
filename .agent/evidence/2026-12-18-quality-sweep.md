# Quality sweep, accessibility, security & open-source readiness - 2026-12-18

This pass was requested on top of the 2026-12-18 landing/E2E-state commits
(`7237dea`) to polish and harden the app, prepare the BYOK-only public
deployment, and make the repository ready to open source. It was verified in
the working tree on 2026-12-18.

## What changed

### Dependencies and supply chain

- Upgraded vulnerable release lines:
  - `@cloudflare/vitest-plugin` `1.4.6` → `1.12.1` (removes old `zod`/miniflare)
  - `wrangler` `4.151.3` → `4.175.0` (removes old `undici`/`ws`)
  - `vite` `7.3.7` → `7.3.8` (critical dev-server advisory)
  - `eslint` `10.13.0` → `10.17.0`, `typescript-eslint` `8.72.0` → `8.76.0`
  - added `@axe-core/playwright` `4.14.1` for automated accessibility audits
- Added pnpm workspace overrides for patched transitive releases still pinned
  by parent packages: `cross-spawn` `7.1.2` and `semver` `7.8.6`.
- `pnpm audit --audit-level=moderate` now reports **0 vulnerabilities**; the
  CI policy gate `node scripts/dependency-audit.ts` passes. `package.json`
  `audit` now runs that policy script; `engines.node` raised to `>=22.18.0`
  to match the native TypeScript tooling requirement (docs updated).

### Security headers on static assets

- Found during the security review: `wrangler.jsonc` sets
  `run_worker_first: ["/api/*"]`, so `/` and `/assets/*` are served directly
  by Workers Static Assets and did **not** receive the Worker's security
  headers (CSP, HSTS, nosniff, frame/referrer protections, COOP/CORP,
  Permissions-Policy).
- Added `apps/web/public/_headers` (copied to `dist/_headers`), matching
  `worker/src/security/headers.ts`; documented that the two must stay in sync.
  The production CSP now applies to the page, scripts and styles as well as
  the API. Verified the page loads and plays under the CSP with zero console
  errors. Added an E2E security test asserting headers on page, fingerprinted
  asset and API, and CSP equality.

### Session token hardening

- The full Chromium E2E run exposed a pre-existing flaky assertion: changing
  the last base64url character of a session-token signature can change only
  unused padding bits, decoding to the same signature bytes and leaving the
  token valid. Fixed both sides:
  - `SigningKeyring.verify` now rejects non-canonical base64url encodings for
    the signature and payload: every textual change to a token is a different,
    invalid token.
  - Added unit tests for non-canonical signature and payload, and a security
    test at the API boundary for a signature that differs only in padding bits.
  - The reliability E2E test flips a middle signature character, exercising
    the signature check itself.

### Accessibility and UX polish

- Landing is now a `<main>` landmark and the game view has a visually hidden
  `<h1>` (axe `landmark-one-main` / `page-has-heading-one` fixes); added
  `.visually-hidden`, a favicon and basic social/theme metadata.
- Focus moves with the view: entering a game focuses the accessible board
  grid; returning to the landing screen scrolls to top and focuses the page
  heading. New-game creation focuses the board when it starts.
- The win dialog marks the page behind it `inert`, traps Tab/Shift+Tab inside
  its actions and restores focus on dismissal; the promotion dialog traps Tab;
  the resignation confirmation is an `alertdialog`, cancels on Escape and
  restores focus to the Resign button.
- BYOK form: invalid fields get `aria-invalid` and receive focus; the privacy
  copy is linked with `aria-describedby`; the API key field is emptied and
  invalid markers cleared on accept/clear; the option list reports
  `aria-busy` while providers load; the landing note is an `aria-live` region.
- Copy/attribution polish: non-Jev providers show `Style:` instead of "Jev's
  style"; error copy for provider key refusals (`forbidden`) and missing games
  on resign is actionable; server/API messages end with full stops.
- Automated axe audits (WCAG 2 A/AA, 2.1 AA, 2.2 AA and best-practice) run in
  Playwright over the landing screen (including BYOK form on the BYOK-only
  server), the game view before/after a move (timeline), and the end-of-game
  dialog. Zero violations in Chromium and Firefox. Accessibility spec grew
  from 5 to 11 tests including focus/inert/Escape coverage.

### BYOK-only release preparation

- Added `scripts/check-byok-release.ts` (`pnpm check:byok`) and wired it into
  CI (`verify`) and the release workflow (`build` job). It asserts:
  - `release.yml` references only the deployment secrets
    `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STATE_SIGNING_KEY`;
  - no provider credential or `SPONSORED_INFERENCE_ENABLED` appears in active
    workflow YAML; no `wrangler secret put` or `--var` in the release workflow;
  - `--secrets-file` contains only `STATE_SIGNING_KEY` in both deploy jobs;
  - `SMOKE_REQUIRE_BYOK_ONLY: '1'` and `scripts/smoke-test.sh` are armed for
    staging and production;
  - `worker/wrangler.jsonc` has no credential/sponsorship vars;
  - `.env.example` defaults `SPONSORED_INFERENCE_ENABLED` to off and has no
    active credential assignments;
  - browser source never names server-only credentials or signing variables.
- `scripts/smoke-test.sh --byok-only` passed against a local single-origin
  BYOK-only server (`/api/providers` demoMode true, all billable providers
  `configured:false`, owner-paid play refused, mock game created).
- Added a **Public BYOK-only launch checklist** to `docs/deployment/README.md`:
  Cloudflare zone/custom-domain prerequisites (including migrating existing
  DNS records if moving the zone off Spaceship), only `STATE_SIGNING_KEY`,
  deleting stale Worker secrets, GitHub environment settings, release smoke
  gates, manual verification, and the rule that local `.env` owner keys are
  never deployed. Added security-header sync guidance and troubleshooting rows.
- `scripts/smoke-test.sh` and the existing release workflow remain BYOK-only;
  owner key remains only in gitignored local `.env` for the laptop/phone test
  service.

### Open-source hygiene and documentation

- Added `LICENSE` (MIT), `SECURITY.md` (private vulnerability reporting,
  scope, BYOK key-handling promises) and `CONTRIBUTING.md` (setup, checks,
  invariants, PR expectations). Linked them from `README.md`; README quick
  start states Node 22.18+ / pnpm 12.14 and lists `pnpm audit` / `pnpm check:byok`.
- Removed the stale `artifacts/cov/coverage-summary.json` snapshot (absolute
  host paths) and ignored `artifacts/cov/`.
- Sanitized personal hostnames/paths in tracked evidence, review packets,
  benchmark artifacts and compendium prose (left `AGENTLOG.md` untracked and
  local-only).
- Refreshed `jev_gambit_compendium.md` counts, E2E status, audit/security notes,
  public deployment checklist link, and regenerated
  `jev_gambit_compendium-inventory.json` from the tracked tree only (no
  `AGENTLOG.md`, generated coverage/build output or absolute host paths).
- Updated `.agent/STATE.md` blocker/next-action notes and local service state.

## Verification (2026-12-18)

| Gate                                                      | Result                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                       | pass                                                                                                                                                                                                                                                                                                            |
| `pnpm lint`                                               | pass                                                                                                                                                                                                                                                                                                            |
| `pnpm typecheck`                                          | pass (all workspace packages + tests)                                                                                                                                                                                                                                                                           |
| `pnpm build`                                              | pass - web **1,614.91 kB / 440.00 kB gzip**, `favicon.svg` + `_headers` copied                                                                                                                                                                                                                                  |
| `pnpm test:unit`                                          | **1,265 passed** / 79 files                                                                                                                                                                                                                                                                                     |
| `pnpm test:integration`                                   | **44 passed** / 10 files                                                                                                                                                                                                                                                                                        |
| `pnpm test:security`                                      | **65 passed** / 17 files                                                                                                                                                                                                                                                                                        |
| `pnpm test:oracle`                                        | **97 passed** / 1 file                                                                                                                                                                                                                                                                                          |
| Total deterministic suite                                 | **1,471 passed** / 107 files                                                                                                                                                                                                                                                                                    |
| `pnpm test:coverage`                                      | **1,374 passed** / 106 files - **93.8% statements / 94.03% lines**, thresholds met                                                                                                                                                                                                                              |
| `node scripts/dependency-audit.ts`                        | pass - no high/critical advisories; `pnpm audit --audit-level=moderate` reports 0 vulnerabilities                                                                                                                                                                                                               |
| `node scripts/check-env-parity.ts`                        | pass - 23 Worker variables, 24 in `.env.example`, 28 documented, 4 platform bindings                                                                                                                                                                                                                            |
| `node scripts/check-byok-release.ts`                      | pass                                                                                                                                                                                                                                                                                                            |
| `bash scripts/check-no-secrets.sh`                        | pass - tracked + untracked-unignored files scanned (no findings)                                                                                                                                                                                                                                                |
| `scripts/smoke-test.sh --byok-only http://127.0.0.1:8799` | `SMOKE OK` - BYOK + mock advertised, no billable provider configured, owner-paid play refused (503), mock game created                                                                                                                                                                                          |
| Playwright Chromium full project (`--project=chromium`)   | **95 passed, 0 failed, 1 skipped** (96 tests; 1 intentional fivefold skip) after rebuilding/restarting the single-origin E2E server with `_headers` and canonical token validation                                                                                                                              |
| Playwright Firefox accessibility spec                     | **11 passed** (incl. axe audits, inert/focus trap, Escape/focus restore)                                                                                                                                                                                                                                        |
| Playwright mobile/mobile-small/tablet a11y + responsive   | **57 passed** (19 tests × 3 viewport projects)                                                                                                                                                                                                                                                                  |
| `wrangler deploy --dry-run`                               | pass - 7 assets read, worker bundle 1,061.38 KiB / 180.82 KiB gzip; bindings only expected DOs/limit/assets + `STATE_SIGNING_KEY_ID`                                                                                                                                                                            |     |
| Manual CSP/browser check                                  | served page has CSP/HSTS/nosniff/frame/referrer headers; app loads, selects mock, enters game, renders canvas, **zero console/page errors**                                                                                                                                                                     |
| Local phone service                                       | `jev-gambit.service` restarted active; `:8788` 200, `:5173` 200, Tailscale phone URL 200. Phone Playwright (390×844): options `sponsored:jev,sponsored:mock`, board-focused on entry, mock game `1.e4a5`, scroll width 390/390, zero console/page errors. Owner key remains local `.env` only (never deployed). |

## Still open / operator steps

- **No public deployment yet.** `wrangler` is unauthenticated on this host and
  there is no git remote; GitHub environments/secrets are not configured.
- **Custom domain for the operator's target site:** the operator's domain zone is
  currently on Spaceship nameservers. A Worker Custom Domain requires the zone
  on Cloudflare; either move the zone (migrating existing DNS records) or use
  the `workers.dev` URL until that is decided. See the public launch checklist
  in `docs/deployment/README.md`.
- Full six-project Playwright matrix (Firefox/WebKit + three viewport projects)
  still needs a CI run; WebKit cannot launch on this host without
  `gstreamer1.0-libav`.
- Optional: renew the bounded `pnpm test:live` suite (up to six billable
  calls). Clef/OpenAI remain contract-fixture verified only.
