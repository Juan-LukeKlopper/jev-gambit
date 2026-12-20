# Jev's Gambit - Agent Work Ledger

**This file is the restart point.** On any session start, read this file, then
`git log --oneline -20`, then `git status`, before doing anything else.

## Current state

| Field                  | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Current phase**      | **Phase 2 - Engineering Stabilization, Complete Product Experience, Performance and Adversarial Verification** - **ACCEPTED**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Next phase**         | **Phase 3 - Model Arena, Security Hardening and Public Release** - **PLANNED** (no Phase 3 tasks started)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Git HEAD**           | `git rev-parse HEAD` - 2026-12-18 static BYOK deployment commit on top of `088a1e3` (quality sweep; experience upgrade `a87f914`, landing fix `225dfc0`, E2E state isolation `7237dea`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Branch**             | `main`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Integration status** | Phase 1 ACCEPTED at `34f17a7`. Phase 2 ACCEPTED: commits `78c96c0` (2A), `b29e6f0` (2B), `ed1473d` (reviewer remediation), `4344c80` (2C), `8a6d869`/`7a93993` (packet/lint), `6fae6fd` (packet end SHA). Independent review (Agent J) APPROVED at tree `b29e6f0` with 2 MEDIUM + 3 LOW findings; P2R-001...004 remediated in `ed1473d`, P2R-005 accepted trade-off. Review packet finalized at `7a93993` / docs HEAD `6fae6fd`. See `.agent/reviews/PHASE-2-REVIEW-PACKET.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Known blockers**     | **Public static BYOK demo is live at <https://jev-gambit.juan-luke.com>**: browser-only rules (`chess-core`), deterministic mock and Jev validation in the page plus a minimal keyless nginx `/api/jev` relay on the existing VPS (new isolated site block and web root; no owner keys, no Worker/DO, no logging/storage, existing sites and DNS untouched). The Cloudflare Worker deployment remains undeployed (`wrangler` unauthenticated on this host; GitHub environments/remotes not configured; release workflow guarded and dry-run verified). Full six-project Playwright matrix still pending in CI (Chromium 95 passed/1 skipped, Firefox a11y 11/11, mobile/mobile-small/tablet 57/57; WebKit host missing `gstreamer1.0-libav`). Deterministic gates (2026-12-18 static deploy): **1,544** total - unit **1,338** (84 files), integration **44**, security **65**, oracle **97**; coverage **1,447** tests at 93.81%/94.02%; dependency audit clean; BYOK release guard, env parity, secret scan, static build and public browser checks pass. Local phone test instance is stopped and disabled (user systemd `jev-gambit.service` inactive; Tailscale Serve `:10000` mapping removed); the owner key remains only in gitignored `.env` locally (never deployed). |

## 2026-12-17 update - post-acceptance review and remediation

An orchestrator review at HEAD `6fae6fd` (2026-12-17, clean tree) re-verified
the deterministic gates and found documentation/remediation gaps. **Phase 2
remains ACCEPTED**; the packet and ledger now record the review scope honestly.
This pass is recorded in
`.agent/evidence/2026-12-17-post-acceptance-reconciliation.md`.

Verified facts reported by that review (not re-run by the ledger edit):

- format/lint/typecheck/build pass; web bundle **1,596.65 kB / 434.15 kB gzip**;
  env parity passes; secret scan passes.
- unit **1,177 passed** (75 files); integration **35 passed** (9 files);
  security **64 passed** (17 files); oracle **97 passed** (1 file).
- coverage run: **1,276 passed** (101 files), **93.46% statements / 93.7%
  lines**, thresholds met.
- Playwright has **6 projects × 88 tests** (chromium, firefox, webkit, mobile,
  mobile-small, tablet). Chromium project at `6fae6fd`: **86 passed, 1 failed,
  1 skipped** in 3.5m. The failure (`tests/e2e/accessibility.spec.ts:72`,
  focus-visible) is a test-technique issue after programmatic `.focus()`
  following a pointer click; CSS `:focus-visible` exists, and another agent is
  fixing it. The historic full-matrix log `artifacts/e2e-chromium.log` was
  **20 failed / 4 skipped / 328 passed (1.9h)** - not green, and the packet's
  earlier "328 passed, 4 skipped" claim was an overstatement.

Findings and remediation:

- **HIGH - local dev and CI missing signing key.** `scripts/e2e-server.sh`
  started `wrangler dev` without `STATE_SIGNING_KEY`, so `POST /api/game`
  returned `500`; `scripts/dev.sh` had the same omission, breaking the README
  quick start on a fresh clone. Another agent is fixing both scripts (with a
  dev-only signing-key fallback and CI timeouts) and the CI Playwright job;
  `tests/e2e/start-server.ts` already passes `--var` and works. Verify those
  uncommitted fixes before accepting them.
- **E2E focus test.** Another agent is fixing
  `tests/e2e/accessibility.spec.ts:72`; the product CSS is not the defect.
- **MEDIUM - stale ledger/docs (fixed in this 2026-12-17 pass).** Reconciled
  `.agent/STATE.md`, `.agent/TASKS.json`, `README.md`,
  `jev_gambit_compendium.md`, the Phase 2 review packets
  (`.agent/reviews/LATEST-REVIEW-PACKET.md` == `PHASE-2-REVIEW-PACKET.md`),
  and `docs/deployment/{README,ENVIRONMENT}.md`. Corrected duplicate/stale
  §7/§8, TBD placeholders, SEC-007/SEC-009 rows (now FIXED with evidence),
  E2E matrix result, and filled §6 Performance from
  `artifacts/bench/BASELINE.md` (single dirty-tree run, mock-provider /
  Miniflare only).
- **Environment cleanup (fixed in this pass).** Removed unused Phase 3
  scaffolding `ARENA_MAX_PLY` / `ARENA_MAX_PROVIDER_CALLS` from
  `worker/src/env.ts`, `.env.example`, and `docs/deployment/ENVIRONMENT.md`;
  renamed documented `API_BASE_URL` to `VITE_API_BASE_URL` to match
  `apps/web/src/main.ts`; documented platform rate-limit namespace `"1001"`
  and the BYOK-only deployment mode; documented the independent sponsored vs
  BYOK concurrency caps. `node scripts/check-env-parity.ts` exits 0.
- **LOW - performance baseline caveat.** `artifacts/bench/BASELINE.md` was
  generated once from a dirty tree (14 changed files) against mock provider /
  Miniflare only; it is a baseline, not a clean reproducible comparison. The
  caveat is recorded in the packet §6.

What remains (not fake-completed):

1. **Full browser matrix rerun** after the signing-key, CI-timeout and focus
   fixes; the historic full-matrix log is not green and the matrix takes ~1.9h.
   Also confirm the CI Playwright job timeout matches the rerun.
2. **Deploy/operator steps:** no deployment yet; `wrangler` is unauthenticated;
   release workflow untested. When deploying, set `STATE_SIGNING_KEY` first
   (required even for a mock/BYOK-only deployment), keep
   `SPONSORED_INFERENCE_ENABLED` off unless intentionally sponsoring, and
   follow `docs/deployment/README.md`.
3. **Provider verification:** TypeSafe Jev live verification is Phase 1 only
   (2026-10-21, hard six-call budget); re-verifying live in Phase 2 was not
   done. Clef and OpenAI are contract-fixture verified only.
4. **Oracle required check:** the `Oracle` CI job exists; adding it to the
   repository's required status checks is a GitHub admin step.
5. **Accepted trade-offs / residual gaps:** SEC-005 (per-game budget is
   consumed by failed calls; deployment-wide hourly cap is the real bound) and
   cookie-less evasion of per-visitor caps are accepted and documented; draw
   claiming is not appliable by design (ADR-014); the branch-concurrency /
   in-flight-isolation tests run on the Node Durable Object harness, not under
   the Workers runtime; sponsored inference is off by default.

## 2026-12-18 update - remediation landed and verified

All 2026-12-17 findings were fixed in the working tree and re-verified by the
orchestrator; full command output is in
`.agent/evidence/2026-12-18-remediation-verification.md`.

- **CI/dev launch path fixed.** `scripts/e2e-server.sh` now passes a test-only
  `STATE_SIGNING_KEY` and checks `/api/providers`; verified `POST /api/game`
  returns 200 (was 500). `scripts/dev.sh` loads `.env` when present and injects
  a dev-only key on a fresh checkout; root `pnpm dev` (package.json) now runs
  `scripts/dev.sh`, and Vite/Worker at `:5173`/`:8788` served `/api/providers`
  and `POST /api/game` successfully. CI Verify timeout 90 min, Playwright step
  60 min, and the e2e-server readiness wait now checks the API.
- **Playwright tests fixed.** `tests/e2e/accessibility.spec.ts` uses real
  keyboard Tab navigation for the focus-visible test;
  `tests/e2e/responsive.spec.ts` waits for the canvas to re-measure after a
  viewport change before clicking. Chromium project: **87 passed, 0 failed,
  1 skipped** (the intentional fivefold deterministic-mock skip); Firefox
  accessibility spec: 5 passed. WebKit accessibility could not launch on this
  host (missing `gstreamer1.0-libav`). The full six-project matrix is still
  pending; no green full-matrix claim is made.
- **Release pipeline fixed (dry-run verified, not deployed).**
  `.github/workflows/release.yml` now packages a self-contained installable
  workspace (root manifests/lockfile/tsconfig, workspace package sources,
  worker source/config, built web assets), verifies the artifact manifest, and
  runs Wrangler from the extracted verified artifact. It is BYOK-only: only
  `STATE_SIGNING_KEY` is passed via `--secrets-file`; no provider credential is
  read or passed and `SPONSORED_INFERENCE_ENABLED` is never set.
  `scripts/smoke-test.sh --byok-only` checks no billable provider is
  configured, mock is available, Jev is advertised as BYOK, owner-paid play is
  refused, and a mock game can be created. Both smoke modes pass against a
  local origin. `scripts/verify-clean-checkout.sh` `--reuse-deps` and
  `.env` exclusion were fixed.
- **Docs/ledger/env reconciled.** Both review packets are byte-identical,
  clean of duplicate blocks/TBDs, with corrected SEC-007/SEC-009 rows, honest
  E2E status, and §6 filled from `artifacts/bench/BASELINE.md`. README and
  compendium carry current status. Deployment docs show rate-limit namespace
  `"1001"`, `VITE_API_BASE_URL`, `STATE_SIGNING_KEY` GitHub environment secret
  for staging/production, and BYOK-only deployment guidance; dead `ARENA_*`
  variables were removed from `worker/src/env.ts`, `.env.example`, and
  `ENVIRONMENT.md`.
- **Verified gates 2026-12-18:** format, lint, typecheck, build (bundle
  1,596.65 kB / 434.15 kB gzip), env parity, secret scan; unit **1,177**
  (75 files), integration **35** (9 files), security **64** (17 files), oracle
  **97** (1 file).
- **Live BYOK path verified** against a local Worker with no operator provider
  key: `/api/providers` reports jev/clef/openai `configured:false`,
  `byok:true`, mock configured, `demoMode:true`; credential-less `jev` game is
  refused 503 `provider-not-configured`; a visitor-supplied Jev key creates a
  game (200) and plays `e4` → model `e5` (200, 1,488 ms, `jev-1.14.0`, one
  billable call). The key was not logged/persisted and is not part of any
  deployment config.
- **Still open:** full six-project Playwright matrix rerun; full `pnpm test:live`
  rerun (one live BYOK call verified 2026-12-18); WebKit host library setup;
  no Cloudflare deployment (`wrangler` unauthenticated); GitHub environments
  need `STATE_SIGNING_KEY` plus the Cloudflare secrets/vars and production
  required reviewers; `Oracle` required-check admin step; compendium inventory
  JSON is stale (tree was dirty); SEC-005 and cookie-less per-visitor cap
  evasion remain accepted documented trade-offs.

## 2026-12-18 experience upgrade - Jev modes, TypeSafe craft, Impeccable UI, game feel

Full record: `.agent/evidence/2026-12-18-experience-upgrade.md`.

- **TypeSafe skill installed** (`.agents/skills/typesafe-ai`, `skills-lock.json`)
  and applied: Jev receives structured named state (side to move, check, board
  - legend, castling rights, en passant target, move numbers, recent SAN,
    code-computed material) and structured per-move criteria (SAN, piece, from/to,
    capture/captured piece, promotion, castling side, en passant, check/checkmate);
    option order deterministically shuffled by FEN + move id; concise
    style-specific questions; server still validates the returned move id.
- **Jev styles** `balanced` / `defensive` / `aggressive` are a closed contract
  enum persisted per game and returned on create/move/branch/state/resign
  responses; landing selector and panel attribution added; old persisted saves
  default to `balanced`; mock never claims Jev or style.
- **Game feel:** human pieces move immediately on selection while Jev thinks
  (optimistic animation, clean rollback on failure/retry); captured pieces
  topple off the board with drift/rotation/fall + dust/sparks; checkmate/game
  over opens a modal win screen with canvas confetti/chess-glyph/firework
  particles (win), restrained draw burst, none for loss, full reduced-motion
  support, focus management and Play again/Review board actions.
- **Impeccable UI refresh:** tournament scoresheet/club ledger direction
  (pale-sage paper, cream slips, deep club-green ink, oxblood accents, serif +
  mono, authored board-mark SVG masthead); `impeccable detect` now reports
  **0 findings** (hero-eyebrow-chip removed). Phone UX fix: first transition
  into game view scrolls to top so the board is visible.
- **Verified 2026-12-18:** format/lint/typecheck/build pass; unit **1,252**
  (79 files), integration **44** (10 files), security **64** (17 files), oracle
  **97**; coverage **1,360** tests (106 files), 93.86% statements / 94.09%
  lines, thresholds met; Playwright Chromium **88 passed / 0 failed / 1 skipped**
  (89 tests, 20.4m under external load; skip is intentional fivefold mock
  limit); env parity + secret scan pass; `impeccable detect` [].
- **Live Jev verified:** defensive `e4`→`Nf6`; aggressive `e4`→`d5`
  (`jev-1.14.0`). Phone Tailscale URL
  `https://<tailnet-host>:10000/` tested at 390×844 with live
  Jev: aggressive mode, human `e4` → Jev `d5`, history `1.e4d5`, zero console
  errors.
- **Local hosting:** user systemd `jev-gambit.service` (enabled/active; runs
  `scripts/dev.sh`, Worker 8788 + Vite 5173) + Tailscale Serve port 10000 →
  127.0.0.1:8788 (tailnet-only). Local `.env` (gitignored, mode 600) holds the
  owner's TYPESAFE key + `SPONSORED_INFERENCE_ENABLED=true` **only for this
  laptop test instance**; never committed/deployed. Public release workflow
  remains BYOK-only. Stop/disable with
  `systemctl --user disable --now jev-gambit`.
- **Still open:** full six-project Playwright matrix not rerun (Chromium green);
  WebKit host `gstreamer1.0-libav` missing; full `pnpm test:live` not rerun;
  no Cloudflare public deployment (`wrangler` unauthenticated); compendium
  inventory JSON stale; local pre-style DO records have no migration (no
  deployment exists).

## 2026-12-18 quality sweep - accessibility, security, open source, BYOK release prep

Full record: `.agent/evidence/2026-12-18-quality-sweep.md`.

- **Dependencies:** upgraded `@cloudflare/vitest-plugin` 1.12.1, `wrangler`
  4.175.0, `vite` 7.3.8, `eslint` 10.17.0, `typescript-eslint` 8.76.0; added
  pnpm overrides `cross-spawn` 7.1.2 and `semver` 7.8.6 (both patched same-major
  releases); added `@axe-core/playwright` 4.14.1. `pnpm audit
--audit-level=moderate` reports **0 vulnerabilities**; `pnpm audit` now runs
  the policy script.
- **Static security headers fixed:** added `apps/web/public/_headers` matching
  `worker/src/security/headers.ts` so `/`, assets and API all carry CSP/HSTS/
  nosniff/frame/referrer/COOP/CORP/Permissions-Policy. E2E asserts headers and
  CSP equality; the app loads and plays under the CSP with zero console errors.
- **Session tokens hardened:** `SigningKeyring.verify` rejects non-canonical
  base64url encodings for signature and payload (a last-character padding-bit
  change had been able to decode to the same signature bytes); unit + security
  tests added; E2E reliability tamper test now flips a middle character.
- **Accessibility/UX:** landing `<main>` landmark, visually hidden game `<h1>`,
  favicon/meta, view-change focus (board grid on game entry; landing heading on
  return), win dialog `inert` background + Tab trap + focus restore, promotion
  Tab trap, resign `alertdialog` with Escape + focus restore, BYOK `aria-invalid`
  focus/clear and `aria-describedby`, option `aria-busy`, live landing note,
  attribution/error copy polish. Added axe WCAG A/AA + best-practice audits for
  landing (incl. BYOK form), game + timeline, and end-of-game dialog: **0
  violations** in Chromium and Firefox; accessibility spec 11 tests.
- **BYOK release guard:** `scripts/check-byok-release.ts` (`pnpm check:byok`)
  wired into CI and release build; asserts release workflow reads only
  deployment secrets, never passes provider/sponsored config, writes only
  `STATE_SIGNING_KEY` via `--secrets-file`, arms `--byok-only` smoke checks for
  staging/production, and that wrangler config / `.env.example` / browser source
  stay BYOK-only. Local `smoke-test.sh --byok-only` passes.
- **Open-source/docs:** added `LICENSE` (MIT), `SECURITY.md`,
  `CONTRIBUTING.md`; README links + Node 22.18 requirement + commands;
  removed stale `artifacts/cov/coverage-summary.json` (ignored `artifacts/cov/`);
  sanitized personal host/path references in tracked docs/artifacts; added the
  **Public BYOK-only launch checklist** (Cloudflare zone/custom-domain
  prerequisites, only `STATE_SIGNING_KEY`, stale-secret deletion, GitHub
  environments, smoke verification, local `.env` never deployed) and security
  header sync notes to `docs/deployment/README.md`; refreshed compendium counts
  and regenerated `jev_gambit_compendium-inventory.json` from the tracked tree.
- **Verified 2026-12-18:** format/lint/typecheck/build pass (web 1,614.91 kB /
  440.00 kB gzip); unit **1,265** (79 files), integration **44** (10 files),
  security **65** (17 files), oracle **97**; coverage **1,374 passed** (106
  files) at **93.8% statements / 94.03% lines**; env parity, secret scan,
  dependency audit, BYOK guard, env smoke pass; Chromium E2E **95 passed, 0
  failed, 1 skipped** (96 tests; skip intentional fivefold mock limitation);
  Firefox accessibility 11/11; mobile/mobile-small/tablet accessibility +
  responsive 57/57; `wrangler deploy --dry-run` bundles cleanly; phone
  Tailscale URL 200.
- **Still open at the point of the sweep:** full six-project Playwright matrix in CI; WebKit host
  `gstreamer1.0-libav`; public deployment (wrangler unauthenticated, no git
  remote/GitHub environments, target DNS zone still on Spaceship - move zone to
  Cloudflare or use `workers.dev`); optional bounded live suite.

## 2026-12-18 static BYOK public deployment

Full record: `.agent/evidence/2026-12-18-static-byok-deploy.md`.

- Added browser-only static build: `GambitApi` interface + `StaticGambitApi`
  (rules/history/branches/resignation/mock/session tokens locally with
  `chess-core`; Jev prompt/response validation ported to
  `apps/web/src/static/{prompt,mock,decision,jev-client}.ts`). Jev is offered
  only legal move ids; an unknown choice fails closed. Idempotent moves and
  branches are namespaced by `(gameId, branchId, key)`. Static mode hides
  "keep me signed in" and stores no game or credential across reloads.
- Added `pnpm build:static` / `pnpm dev:web:static`, a Vite dev `/api/jev`
  proxy that strips browser origin/referer/cookie headers, and a CI static
  build step after E2E.
- Added `deploy/nginx/jev-gambit.conf.example` and
  `docs/deployment/STATIC_BYOK.md`: static root, headers matching
  `apps/web/public/_headers`, denied `/_headers`, content-hashed asset cache,
  and exact `POST /api/jev` keyless relay (no access log, only Authorization +
  JSON content headers forwarded, client `Origin`/cookies dropped, upstream TLS
  verified, query stripped, body cap 64k).
- **Deployed publicly** at <https://jev-gambit.juan-luke.com> from the existing
  VPS using a new isolated nginx server block, web root and the existing
  wildcard certificate. Existing site blocks and DNS were not edited; other
  apps on the host remained HTTP 200. Deployed asset hash matches final
  `pnpm build:static` (`index-CulCnsQB.js`).
- **Verified 2026-12-18:** format/lint/typecheck pass; unit **1,338** (84
  files), integration **44**, security **65**, oracle **97** = **1,544**;
  coverage **1,447** (111 files) at **93.81% statements / 94.02% lines**;
  `pnpm build` server bundle 1,615.06 kB / 440.04 kB gzip; `pnpm build:static`
  1,628.15 kB / 443.83 kB gzip; BYOK guard, env parity (23/24/28), secret scan
  (415 files, 0 findings) pass.
  - Public mock browser run: exactly two options (`byok:jev`,
    `sponsored:mock`), keep-hidden, `1.e4a5`, 19 alternatives, branch + return
    mainline, resignation win screen, 3 same-origin requests, 0 console/page
    errors, empty storage, fresh landing on reload; mobile 390×844 passes too.
  - Public BYOK dummy-key run: field clears on submit, one same-origin POST
    `/api/jev` with Authorization → 401, readable refusal, no move committed,
    key absent from storage/URL/DOM/console, no CSP violations; nginx access
    log shows 0 `/api/jev` hits and logs contain no key.
  - Local static live Jev run with owner key (local only, never deployed):
    `/api/jev` via Vite relay → 200, aggressive `e4` → `d5` by `jev-1.14.0`
    in 383 ms, 19 alternatives, zero errors, no key leak.
- **Still open:** full six-project Playwright matrix in CI / WebKit host
  library; optional Cloudflare Worker deployment (unchanged, not needed for
  the public static demo); full `pnpm test:live` suite not rerun.

## 2026-12-20 compendium removal, typography sweep and commit identity

Full record: `.agent/evidence/2026-12-20-cleanup.md`.

- Removed the project compendium (`jev_gambit_compendium.md`, inventory,
  generator script, ignored dump, README row and `.gitignore` rules).
- Swept all tracked text files and commit messages for AI-style typography:
  em dashes, en dashes, ellipses and curly quotes replaced with ASCII
  punctuation (238 files; zero target characters remain). Intentional
  diagram/code glyphs untouched.
- Fixed commit attribution: a repository-local `.git/config` override
  (`Jevs Gambit Dev <dev@jevs-gambit.local>`) was overriding the global
  identity. Removed it; rewrote all 21 prior commits to
  `Juan-Luke Klopper <jlklopper@protonmail.com>`, preserved timestamps,
  trees and messages, re-signed all commits with GPG key
  `F98A001B1AE1984C`, and force-pushed `main`.
- Verified 2026-12-20: format, lint, typecheck, build (server 1,615.03 kB /
  440.02 kB gzip; static 1,628.13 kB / 443.79 kB gzip), deterministic suite
  1,544 passed, BYOK guard, env parity and secret scan (413 files, 0 findings)
  pass. Local `jev-gambit.service` remains stopped/disabled with the Tailscale
  `:10000` mapping removed; public static demo updated.

## Phase state machine

```
PLANNED → IMPLEMENTING → INTEGRATING → VERIFYING → REVIEWING → ACCEPTED
                ↑                          │
                └── REJECTED → REPAIRING ───┘
```

A phase becomes `ACCEPTED` only when every exit check has **actual execution
evidence** recorded in `.agent/evidence/`. An orchestrator cannot reword a gate
to make it pass.

## Active tasks

See `.agent/TASKS.json` for the authoritative task list and states.
Valid states: `NOT_STARTED`, `IN_PROGRESS`, `IMPLEMENTED`, `TESTED`, `REVIEWED`,
`INTEGRATED`, `ACCEPTED`, `BLOCKED`, `REJECTED`.

Phase 2 tasks are `ACCEPTED` with notes pointing at `.agent/evidence/`,
`.agent/reviews/PHASE-2-REVIEW-PACKET.md`, and `artifacts/bench/BASELINE.md`.
The independent review covered tree `b29e6f0`; remediation commit `ed1473d`
and Phase 2C `4344c80` landed afterwards, with the final packet at `7a93993`
and docs HEAD `6fae6fd`. Phase 3 is `PLANNED` with no tasks.

## Ownership boundaries (Phase 2 - roles A-J, supersedes the Phase 1 table)

| Owner                          | Owns (exclusive)                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestrator                   | `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/src/app.ts`, `.agent/**`, `docs/**`, `README.md`, `PLAN.md`, `SECURITY.md`, `.github/**`, integration commits, phase review packets, gate runs |
| Agent A - Chess Correctness    | `packages/chess-core/**`, chess rules tests, perft/oracle tooling (`scripts/oracle/**`)                                                                                                                                                                                                                                         |
| Agent B - Durable State        | `worker/src/game/**` (turn lifecycle, idempotency, store, handler), `worker/src/game/__tests__/**` - **excluding `worker/src/game/guard-client.ts` and `worker/src/game/budget.ts`**                                                                                                                                            |
| Agent C - Security             | `worker/src/security/**`, `worker/src/game/guard-client.ts`, `worker/src/game/budget.ts`, `worker/src/routes/**`, `packages/contracts/**` (schema changes), `worker/wrangler.jsonc` bindings, and the token-channel edit inside `apps/web/src/api/client.ts`; nothing else in `apps/web/**`                                     |
| Agent D - Game UI              | Phaser board engine, animations, interaction (`apps/web/src/game/**`)                                                                                                                                                                                                                                                           |
| Agent E - Product UX           | Layout, onboarding, accessibility, responsive design, panels (`apps/web/src/ui/**`, `apps/web/src/app.ts`, `apps/web/src/main.ts`, `apps/web/src/state/**`)                                                                                                                                                                     |
| Agent F - Timeline Experience  | Branch navigation, alternatives, probability visualization (`apps/web/**` branch/timeline surfaces)                                                                                                                                                                                                                             |
| Agent G - Testing              | `tests/**` (Playwright specs, fixtures, fault injection), `tests/e2e/**`                                                                                                                                                                                                                                                        |
| Agent H - Performance          | `scripts/bench/**`, benchmark reports in `artifacts/**`                                                                                                                                                                                                                                                                         |
| Agent I - CI/Release           | `.github/workflows/**`, `scripts/**`, `docs/deployment/**`                                                                                                                                                                                                                                                                      |
| Agent J - Independent Reviewer | No implementation ownership. Reviews the integrated tree; may not approve code it authored.                                                                                                                                                                                                                                     |

**Rule:** no two agents edit the same file without explicit coordination from
the orchestrator. If an agent needs a file it does not own, it asks.

**Rule:** implementation agents never run `git commit`. The orchestrator owns
history.

**Rule:** implementation agents never run `pnpm install`. Dependencies are
pre-installed by the orchestrator; new dependencies are requested.

## Commands already run

| Command                                                     | Result                                                                                                |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm install`                                              | OK - 217 packages, workerd + esbuild build scripts allowed via `allowBuilds` in `pnpm-workspace.yaml` |
| `pnpm --filter @jevs-gambit/worker exec wrangler --version` | `4.175.0` (upgraded 2026-12-18; Vitest plugin 1.12.1, Vite 7.3.8)                                     |
| `wrangler dev --port 8788 --local` + `curl`                 | OK - `HTTP 200`, workerd runtime functional                                                           |

Current gate results, E2E results, coverage and performance numbers are
recorded in `.agent/reviews/PHASE-2-REVIEW-PACKET.md` (§5, §6), with supporting
evidence in `.agent/evidence/` and `artifacts/bench/BASELINE.md`. Treat a claim
as verified only when a dated evidence file or review record carries the
command and result.

## Live provider status

**TypeSafe Jev: LIVE VERIFIED** - Phase 1 (2026-10-21, full five-test suite),
plus a live BYOK round-trip through a local Worker with no operator key on
2026-12-18 (one billable decision: `e4` → `e5` by `jev-1.14.0` in 1,488 ms).
`GET /v1/models` on 2026-12-18 returned `jev-latest` (release 2026-10-22) and
`jev-preview` (release 2026-10-14); note the Phase 1 observation below was
`jev-1.13.0` on 2026-10-21 - the live model has since advanced to
`jev-1.14.0`. The full live suite was not rerun in Phase 2/this pass.

`pnpm test:live` runs five tests against the real `api.typesafe.ai` through the
real adapter code path. All five pass. Observed on the live API (Phase 1):

- `POST /v1/systemone` → `HTTP 200` in 250-355 ms per decision.
- The model that answers is **`jev-1.13.0`**; the request alias was `jev-latest`.
- `GET /v1/models` returns exactly two names: `jev-latest` and `jev-preview`
  (both released 2026-09-10). **The weekend plan's claim that "Jev 1.14
  (`jev-1.14.0`) is the newest release from 14 October" is stale and wrong.**
- `usage.input_tokens` observed between 485 and 942 per decision depending on
  the number of candidates; `output_tokens` between 30 and 220 and free of charge.
- The response carries `answers.<id>.probabilities` as an **object** keyed by
  candidate id, exactly as TypeSafe documents, and the values sum to ≈ 1.
- A bad credential returns `HTTP 401` and the adapter maps it to
  `ProviderError('authentication')`.

The live suite is bounded by a **hard call budget of 6** enforced by a counter
in the test file, so a mistaken loop cannot run up a bill. It is excluded from
`pnpm check` and from every release gate.

**Clef and OpenAI Decisions: CODE ACCEPTED / LIVE PROVIDER UNVERIFIED.** No
credentials for either are present in this environment. Their adapters are
verified against documented contract fixtures only.

**Security note:** Jev does no chess validation. Given a deliberately
nonsensical candidate set (White's opening moves offered to Black), the live
model happily selected `e2e4` - a move that is illegal in the real position.
This is direct evidence for the central design property: the provider must be
offered only server-generated legal moves, and the returned identifier must be
re-validated against that set. The API would never have caught it.

## Immediate next actions

1. **Rerun the full Playwright matrix** (`pnpm test:e2e` across all six
   projects) in CI and record the result in evidence; the Chromium project is
   green after the 2026-12-18 quality sweep, Firefox accessibility spec is
   11/11, the historic six-project log is not green, and WebKit needs its host
   library setup (or CI) before it can run here.
2. **Cloudflare Worker deployment (optional; the public static BYOK demo is live):** authenticate `wrangler` and put the target DNS zone on Cloudflare if the Worker custom domain is wanted (migrate existing DNS records, or use the `workers.dev` URL first); set `STATE_SIGNING_KEY`, `CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`, `STAGING_BASE_URL` / `PRODUCTION_BASE_URL` and
   worker names; add production required reviewers; add `Oracle` to required
   status checks. Keep all provider credentials unset/delete stale Worker
   secrets and `SPONSORED_INFERENCE_ENABLED` off for the BYOK-only public
   site; run `scripts/smoke-test.sh --byok-only` after deploy. Optionally run
   `pnpm test:live` (up to six calls) to renew the full live suite.
3. **Static deployment maintenance:** rebuild with `pnpm build:static` and
   deploy only `apps/web/dist`; keep the nginx template/headers in sync with
   `apps/web/public/_headers`; never place `.env` in the web root. The project
   compendium was removed 2026-12-20. Local `jev-gambit.service` is
   stopped/disabled and its Tailscale `:10000` mapping removed; the owner key
   remains only in gitignored `.env` (never deployed).
4. **Phase 3** remains PLANNED: model-vs-model arena, draw-claim endpoint,
   more adapters, public-release hardening. The 2026-12-18 quality sweep
   covered open-source readiness and BYOK-only release preparation.
