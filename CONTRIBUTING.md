# Contributing to Jev's Gambit

Thanks for taking a look. Jev's Gambit is a small pnpm workspace: a Phaser
browser client, a Cloudflare Worker that owns the rules and game state, a
shared contracts package and a thin `chess.js` wrapper.

## Set up

Requirements: **Node 22.18 or newer** (the tooling uses native TypeScript
stripping) and **pnpm 12.14.0** (pinned by `packageManager`; `corepack enable`
is the easiest way to get it).

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` starts the Vite client on `:5173` and the Worker on `:8788`; no
credentials are needed for the mock demo. Copy `.env.example` to `.env` only
if you want operator-configured providers locally. **Never commit `.env` or a
real credential.**

## Checks before a pull request

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test            # unit + integration + security + oracle
pnpm test:coverage   # the thresholds gate
pnpm test:e2e        # Playwright, against the real single-origin app
pnpm audit           # dependency-advisory policy (node scripts/dependency-audit.ts)
pnpm check:byok      # BYOK-only release-configuration guard
node scripts/check-env-parity.ts
bash scripts/check-no-secrets.sh
```

`pnpm test:e2e` takes a while and needs Playwright browsers
(`pnpm exec playwright install chromium firefox`). `pnpm check` chains the
main gates. The live provider suite (`pnpm test:live`) makes real billable
calls and is deliberately excluded from every CI and release gate - do not
add it to a workflow.

## The invariants

Changes must preserve these properties:

1. **The server owns the rules.** The model is offered the complete legal
   move set and may only return the identifier of one of those moves. The
   server looks the identifier up and applies its own move; it never
   reconstructs a move from provider text.
2. **No credential reaches the browser bundle.** Provider keys and signing
   secrets live only in the Worker (or in a visitor's volatile credential
   vault for BYOK). The browser talks only to the same-origin `/api/...`.
3. **BYOK keys stay in memory.** A visitor's key is held in memory for the
   request/page lifetime, never written to storage, never logged, never
   returned and never placed in a URL. `tests/e2e/security.spec.ts` and the
   Worker security tests pin this.
4. **The public deployment is BYOK-only.** The release workflow deploys only
   `STATE_SIGNING_KEY`, sets no provider credentials and no
   `SPONSORED_INFERENCE_ENABLED`, and runs the `--byok-only` smoke gate.
   `scripts/check-byok-release.ts` asserts this; update it deliberately if
   configuration changes.
5. **No secrets in the repository.** Placeholder values only in `.env.example`.
   Run `bash scripts/check-no-secrets.sh` before committing; CI also runs
   Trivy and CodeQL.
6. **Accessibility is part of the interface.** The board has a keyboard and
   screen-reader mirror, dialogs trap focus and restore it, and motion honours
   `prefers-reduced-motion`. Run the accessibility Playwright spec when
   changing UI markup.

## Code layout

| Path                  | Responsibility                                                       |
| --------------------- | -------------------------------------------------------------------- |
| `packages/contracts`  | Shared Zod schemas and API types; no rules engine or provider code   |
| `packages/chess-core` | Thin wrapper over `chess.js`: legal move ids, history, branches, PGN |
| `worker/src`          | Same-origin API, Durable Objects, sessions, provider adapters, guard |
| `apps/web/src`        | Phaser board, DOM UI, timeline, memory-only credential vault         |
| `tests/`              | Integration, security, live (opt-in, billable) and Playwright specs  |
| `docs/deployment`     | Deployment, environment variables, rollback and BYOK-only guidance   |

The architecture decision log is in `.agent/DECISIONS.md`. Keep comments
focused on _why_ when behaviour is subtle (security boundaries, ordering,
failure modes) and keep tests close to the module they cover.

## Pull requests

- Keep changes focused and describe what changed and how it was verified.
- Add or update tests for behaviour changes; keep the coverage thresholds green.
- Follow the existing Prettier/ESLint rules (`pnpm format`, `pnpm lint`).
- Do not commit build output, coverage, local Worker state, `.env` or
  `AGENTLOG.md`.
- Report security issues privately per [SECURITY.md](SECURITY.md), not in a
  public issue or pull request.

By contributing, you agree that your contributions are licensed under the
repository's [MIT License](LICENSE).
