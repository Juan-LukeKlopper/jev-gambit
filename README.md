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

|                    |                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| **Phase**          | 1 complete — foundation and architectural integrity                                                |
| **Tests**          | 394 unit / integration / security, 33 end-to-end, 5 against the live Jev API                       |
| **Live providers** | TypeSafe Jev **verified live** · Clef and OpenAI Decisions verified against contract fixtures only |
| **Deployment**     | Cloudflare Workers, same-origin, Durable Objects                                                   |

The board plays. The rules are the server's. Jev is live-verified. The
alternate-timelines UI is Phase 2.

---

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm dev            # web on :5173, worker on :8788
```

`pnpm dev` runs the Vite dev server and `wrangler dev` together. The dev
server proxies `/api` to the worker, so the browser only ever talks to one
origin.

To play against the deterministic mock model with no credentials at all, open
the app and start a game — mock mode is the default when no provider
credential is configured.

### Commands

```bash
pnpm format:check    # prettier
pnpm lint            # eslint
pnpm typecheck       # tsc, strict, across every package
pnpm build           # production build of the web app
pnpm test:unit       # chess rules, contracts, provider adapters
pnpm test:integration # the real Worker, in the real Workers runtime
pnpm test:security   # adversarial tests against the real Worker
pnpm test:e2e        # Playwright, against the built app and the real API
pnpm test:live       # real provider calls — needs credentials, and a budget
pnpm test:perft      # the deep perft reference run (slow, on demand)
pnpm check           # everything that gates a release, in order
```

---

## Configuration

Nothing is required to run the application in mock mode. To play against a real
model, see [`docs/deployment/ENVIRONMENT.md`](docs/deployment/ENVIRONMENT.md)
for every variable, and `.env.example` for a template.

Two things are worth knowing before you deploy:

**A public deployment does not spend its own money on visitors by default.**
`SPONSORED_INFERENCE_ENABLED` is off. Creating a game needs no authentication,
so with it off, a visitor who has not brought their own key cannot make the
deployment spend anything at all. Turn it on for a sponsored demo and keep
`INFERENCE_HOURLY_BUDGET` tight.

**A visitor's own key never touches the server's storage.** It is held in
volatile memory for the lifetime of one request, used for one call, and
discarded. It is never logged, never persisted, never returned.

---

## Architecture

```
Browser (Phaser board + DOM panels)
  → typed API client → same-origin /api
  → schema validation → session verification
  → Durable Object (authoritative state, branch tree, idempotency)
  → legal candidate generation (chess.js)
  → inference guard (deployment-wide budget and concurrency)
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

| Package               | What it is                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts`  | The shared, runtime-validated seam between browser, worker and providers. Zod schemas; no engine, no provider knowledge.    |
| `packages/chess-core` | A thin, well-tested wrapper over `chess.js`: stable legal-move identifiers, complete history, branchable lines, PGN. No AI. |
| `worker/src`          | The same-origin API: authoritative rules, signed sessions, the Durable Object, the inference guard, the provider adapters.  |
| `apps/web`            | The browser client: Phaser 4 board, product UI, typed API client.                                                           |

---

## Why it is built this way

**The model cannot cheat.** It never generates chess notation. It chooses an
identifier from a list the server generated. If it names something that was not
offered, the turn fails closed — there is no fallback move, and the server
never reports a decision the model did not make.

**The browser cannot cheat either.** It does not submit a legal-move list, a
position, a provider or an upstream URL. Every request is validated against a
strict schema, and the server rebuilds the game from its own record.

**One move, one provider call.** Every request carries an idempotency key. The
Durable Object is the single serialisation point, so two identical requests
arriving at the same moment produce one decision and the same answer twice.
A request that has already completed is answered from the record.

**Nothing is spent without a budget.** A deployment-wide guard sits in front of
every billable call: an hourly budget across the whole deployment, a
concurrency cap, and the sponsorship gate.

---

## Documentation

|                                              |                                                        |
| -------------------------------------------- | ------------------------------------------------------ |
| [`PLAN.md`](PLAN.md)                         | The original weekend build plan this grew from         |
| [`docs/deployment/`](docs/deployment/)       | Deployment, rollback, and every environment variable   |
| [`.agent/DECISIONS.md`](.agent/DECISIONS.md) | The architecture decision log, with reasons            |
| [`.agent/reviews/`](.agent/reviews/)         | The Phase 1 review packet and the full security review |

---

## Licence

MIT.
