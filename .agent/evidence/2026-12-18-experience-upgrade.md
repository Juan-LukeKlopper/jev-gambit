# 2026-12-18 — Jev modes, TypeSafe prompt craft, Impeccable UI refresh, game feel

**Recorded by:** orchestrator
**Date:** 2026-12-18
**Base commit:** `8e8f5eb` (post-acceptance remediation), plus uncommitted
experience-upgrade changes at time of writing.

## Skills installed

- **TypeSafe** (`.agents/skills/typesafe-ai/SKILL.md`, `skills-lock.json`,
  source `typesafe-ai/skills` commit `302eea662c54bca6730873fe245bec1d69ebc23d`)
  installed via `npx skills add typesafe-ai/skills --skill typesafe-ai`
  (OpenCode detected non-interactively). Used for the Jev question/state/criteria
  redesign and mode instructions.
- **Impeccable** installed project-locally into `.opencode/skills/impeccable`
  and `.opencode/commands/impeccable.md` via
  `impeccable install --project --yes --providers=opencode --no-hooks`.
  `.opencode/` is ignored as local harness tooling (`.prettierignore`,
  `eslint.config.js`, `.gitignore` updated so third-party skill scripts do not
  fail repo format/lint gates).

## Jev/TypeSafe changes (backend + contracts + chess-core)

- New closed style set: `JEV_STYLES = ['balanced', 'defensive', 'aggressive']`,
  `jevStyleSchema`, `JevStyle` exported from `@jevs-gambit/contracts`.
- `CreateGameRequest.style?` (optional, server defaults `balanced`);
  `CreateGameResponse.style`, `MoveResponse.style`, `BranchResponse.style`
  (via move response), `GameStateResponse.style` required; style persisted in
  authoritative `GameState` and passed to opening, normal and recovery model
  turns. `DecisionInput.style?: JevStyle` optional for fixture compatibility.
- Jev state payload redesigned per TypeSafe skill: named non-duplicated facts
  (`sideToMove`, `inCheck`, board rows + legend, structured castling rights,
  `enPassantTarget` or null, move numbers, recent SAN moves, code-computed
  material counts). `inCheck` is populated by chess-core from chess.js
  (`isCheck`) and added as optional to `DecisionState`.
- Jev option criteria are structured JSON with concrete per-move facts:
  SAN, piece, from/to, capture + captured piece, promotion, castling side,
  en passant, check, checkmate (derived from chess.js SAN suffixes; no second
  engine). Option keys remain move ids; server-side membership validation
  unchanged.
- Deterministic option order is seeded by FEN + move id to reduce systematic
  first-option bias (Jev is known to lean toward the first option).
- Style-specific concise instructions:
  - balanced: “Which legal chess move is strongest for {side}?”
  - defensive: “Which legal chess move is the safest and most defensive for {side}?”
  - aggressive: “Which legal chess move is the strongest attacking move for {side}?”
- Clef/OpenAI keep their string criteria/wire shapes and receive the same
  style-aware instructions; mock is unaffected.
- Tests added/updated: contracts style tests, provider request-shape tests
  (per style + structured criteria + state), chess-core decision-state test,
  worker game style tests (opening/normal/recovery), integration style
  persistence across create/move/branch/state/resign; strict schema and
  default-balance tests.

## Frontend game feel + integration

- **Optimistic human move:** `app.ts` computes the local `MoveHint` (castling,
  en passant, promotion flags), advances the local rules copy and starts the
  Phaser human animation immediately while the `/api/move` request is in
  flight; input stays locked; on success only the model reply is animated and
  the authoritative state reconciled; on failure the board rolls back to the
  pre-move FEN without ghost pieces and retry reuses the idempotency key.
  Restore/branch paths still draw authoritative positions.
- **Capture animation:** `toppleAndDestroy` in `animations.ts` tilts/rotates
  the captured piece off the board with gravity-style fall, sideways drift,
  scale-down and fade; `board.ts` adds outward-direction dust puffs and glints
  and recycles piece views (rotation reset); en passant removes/falls the
  correct captured pawn; `performMove` overlaps capture fall with attacker
  slide; reduced motion destroys at once with no effects.
- **Win screen:** new `ui/win-screen.ts` + `ui/win-particles.ts`; modal dialog
  with outcome classes `win-screen--win/loss/draw`, accurate provider
  attribution (mock never called Jev), Play again/Review board actions,
  Escape/close/focus restoration, shown once on transition to game over
  (suppressed on restore/branch switch). Canvas particle system: confetti
  cannons + rising chess glyphs + gold firework bursts for a win, small
  restrained burst for a draw, none for a loss; stops itself; reduced motion
  skips loop/canvas particles; resize-aware, mobile + desktop CSS.
- **Style selector + state:** landing fieldset "Jev's style" with
  `#landing-style-balanced|defensive|aggressive` radios and note; `LandingModel.style`,
  `onSelectStyle`, `AppState.style`, `app.selectStyle`, `CreateGameInput.style?`,
  persistence `SavedGame.style` with backward-compatible `balanced` default;
  create/move/branch/state/sync responses update style; panels show active
  style for non-mock providers (`Jev's style: …`), mock never claims style.
- **Phone UX fix (orchestrator):** on narrow screens the Play button sits below
  the landing content; `main.ts` now scrolls to top only on the first transition
  from landing/creating to the game view, so the board is visible after Play.
- Updated E2E tests: new style-selection test, win-screen assertion/dismissal,
  PGN export after dismissing win dialog; `dismissWinScreen` helper.
- `apps/web/src/main.ts`, `state`, `api/client` and all unit tests updated for
  required response `style` fields.

## Impeccable visual refresh

- Direction: **tournament scoresheet / club ledger** — pale-sage paper ground,
  cream slips, deep club-green ink/actions, oxblood danger, hairline rules,
  serif display + mono notation; authored board-mark SVG masthead, double rule,
  asymmetric landing (conditions left, pairing sheet right), scoresheet-styled
  game panels/timeline/modal, no gradients/pills/tracked-caps eyebrow.
- `impeccable detect apps/web/index.html apps/web/src/styles/main.css --json`:
  before flagged `hero-eyebrow-chip`; after **[]** (0 findings).
- Screenshots verified at 1280×800, 390×844, 320×568 by design agent (no
  console errors, no horizontal overflow); orchestrator Playwright checked
  landing/game view at desktop and phone.

## Verification (orchestrator, 2026-12-18)

| Check                                                                                       | Outcome                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                         | pass                                                                                                                                                                                                                                                      |
| `pnpm lint`                                                                                 | pass                                                                                                                                                                                                                                                      |
| `pnpm typecheck`                                                                            | pass (all workspaces)                                                                                                                                                                                                                                     |
| `pnpm build`                                                                                | pass — bundle 1,612.44 kB / 439.39 kB gzip                                                                                                                                                                                                                |
| `pnpm test:unit`                                                                            | 79 files, **1,252 passed**                                                                                                                                                                                                                                |
| `pnpm test:integration`                                                                     | 10 files, **44 passed**                                                                                                                                                                                                                                   |
| `pnpm test:security`                                                                        | 17 files, **64 passed**                                                                                                                                                                                                                                   |
| `pnpm test:oracle`                                                                          | 1 file, **97 passed**                                                                                                                                                                                                                                     |
| `pnpm test:coverage`                                                                        | 106 files, **1,360 passed**; 93.86% statements / 94.09% lines; thresholds met                                                                                                                                                                             |
| Playwright Chromium project                                                                 | **88 passed, 0 failed, 1 skipped** (89 tests; 20.4m under external host load); skipped = intentional fivefold deterministic-mock limitation                                                                                                               |
| `node scripts/check-env-parity.ts`                                                          | exit 0                                                                                                                                                                                                                                                    |
| `bash scripts/check-no-secrets.sh`                                                          | 396 files, no secrets                                                                                                                                                                                                                                     |
| `impeccable detect` (index.html + main.css)                                                 | `[]`                                                                                                                                                                                                                                                      |
| Live Jev modes (local Worker, user key, no secret printed)                                  | defensive `e4` → `Nf6`; aggressive `e4` → `d5`; both 200 by `jev-1.14.0` (1.8 s / 1.0 s)                                                                                                                                                                  |
| Phone URL end-to-end (`https://cosmicstation.taild936d8.ts.net:10000/`, 390×844 Playwright) | new UI loads; sponsored Jev selected; Aggressive style note updates; Play → game; human `e4` → Jev `d5`, history `1.e4d5`; zero console errors                                                                                                            |
| Local hosting                                                                               | user systemd `jev-gambit.service` active (dev.sh Worker 8788 + Vite 5173); Tailscale Serve tailnet-only `:10000` → `127.0.0.1:8788`; workstreams root/`/sweep` untouched; `.env` local-only has TYPESAFE key + SPONSORED enabled for this laptop instance |

## Not done / caveats

- Full six-project Playwright matrix (chromium, firefox, webkit, mobile,
  mobile-small, tablet) was not rerun in this pass; Chromium project is green.
  WebKit still needs its host library setup (`gstreamer1.0-libav`) on this host.
- Live Jev calls were made only for verification (modes + phone flow); full
  `pnpm test:live` suite not rerun. Clef/OpenAI remain fixture-only.
- The phone-hosted local instance uses the owner's key for sponsored local
  testing only (`.env`, gitignored, never included in deployment configs).
  The public release workflow remains BYOK-only and never reads provider keys.
- No Cloudflare public deployment yet; `wrangler` remains unauthenticated.
- Local DO records created before `style` existed lack it; no migration added
  for pre-deployment local state (fresh dev state is clean).
- `jev_gambit_compendium-inventory.json` still stale; regenerate from clean tree.
