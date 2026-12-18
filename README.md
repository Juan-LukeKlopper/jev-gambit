# Jev's Gambit

**Play chess against Jev — a decision model that sees every legal move and has to pick one.**

> Jev can choose any move it wants. We just don't let it cheat.

Jev is a decision model, not a chess engine. It is handed the complete set of
legal moves for the position and chooses one. The server owns the rules: it
enumerates the legal moves with `chess.js`, offers exactly that set to Jev, and
accepts only the **identifier** of one of them. The move that gets applied is
the one the server looked up — never one reconstructed from the model's
answer. An illegal move from the model is structurally impossible.

Afterwards you can rewind and see what else Jev considered playing. That
second feature is the point of the whole thing: it turns a game into an
experiment.

---

## Status

|                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase**          | **Phase 2 complete (accepted)** — engineering stabilization, product experience, performance baseline and adversarial verification. Phase 3 (model-vs-model arena, public release) is planned.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Tests**          | **1,544 deterministic tests**: 1,338 unit (84 files), 44 integration (10 files), 65 security (17 files), 97 oracle (1 file). The coverage gate runs 1,447 tests (unit + integration + security, 111 files) at 93.81% statements / 94.02% lines, thresholds met. Playwright: **96 tests × 6 projects** (chromium, firefox, webkit, mobile, mobile-small, tablet).                                                                                                                                                                                                                                                                                         |
| **End-to-end**     | Matrix configured for all six projects. Chromium project after the 2026-12-18 quality sweep: **95 passed, 0 failed, 1 skipped** of 96 tests (the skip is the intentional fivefold-repetition deterministic-mock limitation); Firefox accessibility spec 11/11; accessibility + responsive specs across mobile, mobile-small and tablet projects 57/57. The historic full-matrix log was 20 failed / 4 skipped / 328 passed (1.9h); a full six-project rerun is still pending in CI, and WebKit could not launch on this host (missing host library). See `.agent/evidence/2026-12-18-quality-sweep.md` and `.agent/reviews/PHASE-2-REVIEW-PACKET.md` §5. |
| **Live providers** | TypeSafe Jev **live-verified in Phase 1** (2026-10-21) and **re-verified live 2026-12-18** through the local Worker and the browser-only static build, including BYOK and modes (`jev-1.14.0`; e.g. aggressive answered `e4` with `d5`, defensive with `Nf6`). Clef and OpenAI Decisions are **contract-fixture verified only**.                                                                                                                                                                                                                                                                                                                         |
| **Security**       | Dependency audit clean (`node scripts/dependency-audit.ts`; patched transitive overrides for cross-spawn/semver); strict CSP, HSTS, nosniff, frame and referrer protections on both static assets and API in the Worker and in the public nginx static deployment; BYOK release guard (`pnpm check:byok`) and `--byok-only` smoke gate; visitor keys memory-only and sent to the keyless relay only in the `Authorization` header; automated axe WCAG A/AA + best-practice audits in Playwright; see [`SECURITY.md`](SECURITY.md).                                                                                                                       |
| **Deployment**     | **Public static BYOK demo live at <https://jev-gambit.juan-luke.com>**: browser-only rules (`chess-core`) and deterministic mock plus a minimal keyless nginx relay for visitors' own Jev keys (no owner keys, no Worker, no storage/logging), served from the existing VPS without touching other sites or DNS; see [`docs/deployment/STATIC_BYOK.md`](docs/deployment/STATIC_BYOK.md). The Cloudflare Worker deployment (same-origin API, Durable Objects) is workflow-ready and dry-run verified but not deployed.                                                                                                                                    |

_Deterministic counts above were re-verified on 2026-12-18 after the
experience upgrade (Jev styles, optimistic human moves, capture animation,
win screen, UI refresh), landing simplification, the accessibility/security
quality sweep and the static BYOK build/deployment; the full six-project E2E
matrix is still pending in CI and its status is recorded honestly in
`.agent/STATE.md` and `.agent/evidence/2026-12-18-quality-sweep.md`._

**Two build shapes.** The public demo is a **static BYOK build**: chess rules,
legal-move generation, the deterministic mock and Jev response validation run
in the browser with `chess-core`, and a single keyless nginx endpoint relays
only `POST /api/jev` to TypeSafe with the visitor's own key (see
[`docs/deployment/STATIC_BYOK.md`](docs/deployment/STATIC_BYOK.md)). The
server-authoritative Cloudflare Worker build described in the rest of this
README remains intact, guarded and tested against the full deterministic and
Playwright suites.

### What you can do

- **Play the deterministic mock demo** with no credentials at all.
- **Choose a provider** on the landing screen: mock/demo, an operator-configured
  real provider when the deployment has one, or **BYOK** — "Use my own … key"
  for TypeSafe Jev (and the other supported providers). A deployment with
  **no owner key** still offers BYOK plus the mock demo.
- **Choose Jev's style**: **Balanced**, **Defensive**, or **Aggressive**,
  saved with the game and sent as a concise style-specific judgment (the
  server still owns the rules and accepts only a server-generated move id).
  Jev receives structured state and per-move facts (captures, checks, castling,
  promotion, en passant, material, check status), not a long LLM prompt.
- **Move immediately**: your piece starts moving as soon as you make a legal
  move, while Jev is thinking; a rejected move rolls the board back cleanly.
  Captured pieces topple off the board with dust and sparks; checkmate and
  other endings open a result dialog with particle celebration for a win
  (honouring `prefers-reduced-motion`).
- **A crafted club-scoresheet interface** — a purpose-built tournament ledger
  look rather than default dark SaaS cards, with a mode selector, accessible
  responsive layout and full keyboard/screen-reader support.
- **Enter your own TypeSafe Jev key** on the landing screen. It stays in memory
  only: never persisted to browser storage, never logged, never placed in a
  URL, and cleared on reload. The deployment spends nothing when
  `SPONSORED_INFERENCE_ENABLED` is off (the default).
- **Rewind and explore alternate timelines**: view "what else would you have
  played?", preview alternatives, play a branch, and return to the mainline.
  Branching costs no extra provider call; preference values are labelled as
  preference, not a chance of winning. Draw claiming is not implemented and
  the interface shows no claim control.
- **Export the game as PGN**, restart, or resign.
- **Keep a game across reloads** with local persistence and reconnect/session
  recovery in the Worker build; the static BYOK build intentionally keeps no
  game or key across reloads.
- **Play with a keyboard or screen reader**; the board is responsive across
  phone, tablet and desktop and honours reduced-motion preferences.
- **Trust the attribution**: the interface names the provider that actually
  answered — the mock is shown as "Mock (deterministic)", never as Jev.

---

## Quick start

Requires Node 22.18 or newer and pnpm 12.14 (`corepack enable`).

```bash
pnpm install --frozen-lockfile
pnpm dev            # web on :5173, worker on :8788
```

`pnpm dev` runs the Vite dev server and `wrangler dev` together. The dev
server proxies `/api` to the worker, so the browser only ever talks to one
origin.

The browser-only static BYOK build (no Worker) is:

```bash
pnpm build:static     # VITE_GAMBIT_MODE=static → apps/web/dist
pnpm dev:web:static   # local static build; Vite relays /api/jev with no browser Origin
```

`pnpm dev` works on a fresh clone in **mock mode with no credentials**. When
`STATE_SIGNING_KEY` is not set in `.env` or the environment, the dev script
injects a dev-only local signing key so game creation works; a real deployment
must set its own `STATE_SIGNING_KEY` secret (see
[`docs/deployment/`](docs/deployment/)).

To play against a **real provider**, either:

1. open the app, choose a BYOK option on the landing screen, and enter your
   own key there; or
2. copy [`.env.example`](.env.example) to `.env` and fill in operator
   credentials (`TYPESAFE_API_KEY`, `TYPESAFE_MODEL`, etc.), then run
   `pnpm dev`.

With no operator credentials, the mock demo and BYOK options remain available
and the deployment spends nothing as long as `SPONSORED_INFERENCE_ENABLED`
stays off (`false`). See
[`docs/deployment/ENVIRONMENT.md`](docs/deployment/ENVIRONMENT.md) for every
variable and the BYOK-only deployment notes.

### Commands

```bash
pnpm format:check     # prettier
pnpm lint             # eslint
pnpm typecheck        # tsc, strict, across every package
pnpm build            # production build of the web app (Worker build)
pnpm build:static     # browser-only BYOK build (static files + keyless relay)
pnpm test:unit        # chess rules, contracts, provider adapters, web modules
pnpm test:integration # the real Worker, in the real Workers runtime
pnpm test:security    # adversarial tests against the real Worker
pnpm test:oracle      # differential rules verification against python-chess
pnpm test:coverage    # unit + integration + security with coverage thresholds
pnpm test:e2e         # Playwright matrix, against the built app and real API
pnpm bench            # reproducible benchmark baseline (mock provider, local)
pnpm test:live        # real provider calls — needs credentials, and a budget
pnpm test:perft       # the deep perft reference run (slow, on demand)
pnpm audit            # dependency advisory policy
pnpm check:byok       # BYOK-only release configuration guard
pnpm check            # format, lint, typecheck, build, deterministic tests, e2e
```

`pnpm test:live` is excluded from `pnpm check` and every release gate by
policy; it is bounded by a hard six-call budget in the test file.

---

## Configuration

Nothing is required to run the application in mock mode. To play against a real
model, see [`docs/deployment/ENVIRONMENT.md`](docs/deployment/ENVIRONMENT.md)
for every variable, and [`.env.example`](.env.example) for a template.

Two things are worth knowing before you deploy:

**A public deployment does not spend its own money on visitors by default.**
`SPONSORED_INFERENCE_ENABLED` is off. Creating a game needs no authentication,
so with it off, a visitor who has not brought their own key cannot make the
deployment spend anything at all. Turn it on for a sponsored demo and keep
`INFERENCE_HOURLY_BUDGET` tight. Even with no operator provider keys
configured, a BYOK-only deployment serves the mock demo and visitors' own-key
options while spending nothing.

**A visitor's own key never touches storage.** In the browser it lives in
memory only (never `localStorage`/`sessionStorage`, never a URL, never logged,
cleared on reload). In the Worker it is held in volatile memory for the
lifetime of one request, used for one call, and discarded. It is never logged,
never persisted, never returned. Sponsored and visitor-funded inference are
bounded by independent concurrency caps; a BYOK call is charged to the
visitor, not the deployment budget.

---

## Architecture

```
Browser (Phaser board + DOM panels + timeline)
  → typed API client → same-origin /api
  → schema validation → session verification
  → Durable Object (authoritative state, branch tree, idempotency)
  → legal candidate generation (chess.js)
  → create-game admission limiter (anonymous games, fail-open)
  → inference guard / reservation ledger (sponsored budget, fail-closed;
    independent BYOK concurrency cap)
  → provider adapter (Jev / Clef / OpenAI / mock)
  → candidate membership validation → the move the server looked up
```

The separation is the product:

- `chess.js` decides **what may legally happen**.
- The model decides **which of those moves to play**.
- The server decides **what is accepted**.
- Phaser decides **how it feels**.

A provider adapter never sees a legal-move list from the client, and the
rules engine never sees a provider's wire format. Adding a provider does not
touch either.

### Packages

| Package               | What it is                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/contracts`  | The shared, runtime-validated seam between browser, worker and providers. Zod schemas; no engine, no provider knowledge.                         |
| `packages/chess-core` | A thin, well-tested wrapper over `chess.js`: stable legal-move identifiers, complete history, branchable lines, fivefold/draw adjudication, PGN. |
| `worker/src`          | The same-origin API: authoritative rules, signed sessions, Durable Objects, reservation ledger, admission limiter, provider adapters.            |
| `apps/web`            | The browser client: Phaser 4 board, product UI, timeline panel, BYOK vault, persistence, typed API client.                                       |

---

## Why it is built this way

**The model cannot cheat.** It never generates chess notation. It chooses an
identifier from a list the server generated. If it names something that was not
offered, the turn fails closed — there is no fallback move, and the server
never reports a decision the model did not make.

**The browser cannot cheat either.** It does not submit a legal-move list, a
position or an upstream URL. Every request is validated against a strict
schema, and the server rebuilds the game from its own record. The session
token travels in an `Authorization` header, never in a URL.

**One move, one provider call.** Every request carries an idempotency key. The
Durable Object is the single serialisation point, so two identical requests
arriving at the same moment produce one decision and the same answer twice,
including duplicate branch requests. A request that has already completed is
answered from the record.

**Nothing is spent without a budget.** A deployment-wide reservation ledger
sits in front of every billable call: an hourly budget across the whole
deployment for sponsored inference, a concurrency cap, and the sponsorship
gate. Visitor-funded (BYOK) calls are accounted separately from the owner's
budget.

---

## Documentation

|                                                                    |                                                                                                                         |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| [`PLAN.md`](PLAN.md)                                               | The original weekend build plan this grew from                                                                          |
| [`docs/deployment/`](docs/deployment/)                             | Deployment, rollback, every environment variable, the public BYOK-only launch checklist and the static BYOK nginx relay |
| [`docs/deployment/STATIC_BYOK.md`](docs/deployment/STATIC_BYOK.md) | Browser-only BYOK build, keyless relay constraints and public verification checklist                                    |
| [`SECURITY.md`](SECURITY.md)                                       | How to report a vulnerability privately, scope, and the BYOK key-handling promises                                      |
| [`CONTRIBUTING.md`](CONTRIBUTING.md)                               | Setup, checks, core invariants and pull-request expectations                                                            |
| [`.agent/DECISIONS.md`](.agent/DECISIONS.md)                       | The architecture decision log (ADR-001…015), with reasons                                                               |
| [`.agent/reviews/`](.agent/reviews/)                               | The Phase 2 review packet and independent review, plus the Phase 1 packet and security review                           |
| [`.agent/STATE.md`](.agent/STATE.md)                               | The current work ledger and the 2026-12-17 post-acceptance remediations/open items                                      |
| [`jev_gambit_compendium.md`](jev_gambit_compendium.md)             | Condensed project index and reading routes                                                                              |

---

## Licence

MIT — see [`LICENSE`](LICENSE).
