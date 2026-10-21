# Environment variables and secrets

Every configuration value the application understands, in one place.

The authoritative list is the `WorkerEnv` interface in
[`worker/src/env.ts`](../../worker/src/env.ts). The template a developer
copies is [`.env.example`](../../.env.example). This document describes all
of them. `scripts/check-env-parity.ts` fails if the three ever disagree, so
if you add a variable, add it to all three.

## How the values reach the application

| Where it runs        | How the value is provided                                          | Committed to git? |
| -------------------- | ------------------------------------------------------------------ | ----------------- |
| Local development    | `.env` (git-ignored) or `worker/.dev.vars` (git-ignored)           | Never             |
| CI (tests)           | Absent — the suites must not need a credential                     | Never             |
| Staging / production | `wrangler secret put` (a Worker secret) or `wrangler.jsonc` `vars` | Never             |

Application-owned provider credentials are **secrets**: they exist only in the
Worker's secret store. They are never present in `vars`, never in the
repository, and never in a build artifact. The browser bundle must never
contain one — the browser calls `/api/…` on the same origin, and only the
Worker talks to a provider.

## Worker variables

| Variable                             | Required          | Default                               | What it does                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------ | ----------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STATE_SIGNING_KEY`                  | Yes in production | —                                     | HMAC key used to sign session state tokens. Must be at least 32 characters of entropy. Rotating it invalidates every session that is already signed.                                                                                                                                                                                                                                     |
| `STATE_SIGNING_KEY_ID`               | No                | `k1` (set in `worker/wrangler.jsonc`) | The key identifier advertised inside signed tokens, so a key can be rotated without invalidating every session at once. Bump it when `STATE_SIGNING_KEY` rotates.                                                                                                                                                                                                                        |
| `STATE_SIGNING_KEY_PREVIOUS`         | No                | Unset                                 | The previous signing key, accepted for **verification only** during a rotation. Set it while the old key is still in use, then remove it.                                                                                                                                                                                                                                                |
| `STATE_SIGNING_KEY_PREVIOUS_ID`      | No                | Unset                                 | The identifier that goes with `STATE_SIGNING_KEY_PREVIOUS`.                                                                                                                                                                                                                                                                                                                              |
| `TYPESAFE_API_KEY`                   | No                | Unset                                 | Credential for the TypeSafe provider. Unset means the application runs in demo mode: the deterministic mock provider answers every turn and no paid inference happens.                                                                                                                                                                                                                   |
| `TYPESAFE_MODEL`                     | No                | Unset                                 | The TypeSafe model identifier, for example `jev-latest`. Only meaningful when `TYPESAFE_API_KEY` is set.                                                                                                                                                                                                                                                                                 |
| `CLOUDFLARE_API_TOKEN`               | No                | Unset                                 | Credential for the Cloudflare provider (Clef). Only meaningful when the Cloudflare provider is enabled. This is the _provider_ credential; it is unrelated to the Cloudflare **deployment** token used by CI.                                                                                                                                                                            |
| `CLOUDFLARE_ACCOUNT_ID`              | No                | Unset                                 | The Cloudflare account that owns the model used by the Cloudflare provider.                                                                                                                                                                                                                                                                                                              |
| `OPENAI_API_KEY`                     | No                | Unset                                 | Credential for the OpenAI provider. Unset means that provider is unavailable.                                                                                                                                                                                                                                                                                                            |
| `OPENAI_MODEL`                       | No                | Unset                                 | The OpenAI model identifier. Only meaningful when `OPENAI_API_KEY` is set.                                                                                                                                                                                                                                                                                                               |
| `SPONSORED_INFERENCE_ENABLED`        | No                | `false`                               | Whether this deployment spends **its own** provider credentials on a visitor behalf. **Off by default, and it should stay off for a public deployment.** Creating a game requires no authentication, so with this off a visitor cannot make the deployment spend money at all; only a visitor who supplies their own key can. With it on, the hourly budget below still caps the damage. |
| `INFERENCE_HOURLY_BUDGET`            | No                | `200`                                 | Maximum billable provider calls per hour across the **whole deployment**. This is the control that actually bounds abuse: the per-session budget is reset by every new game, this one is not.                                                                                                                                                                                            |
| `SESSION_PAID_REQUEST_BUDGET`        | No                | `60`                                  | Maximum billable provider requests allowed per session per hour. Requests beyond this are rejected **before** any provider call is made.                                                                                                                                                                                                                                                 |
| `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` | No                | `4`                                   | Maximum concurrent outbound provider calls across the whole deployment.                                                                                                                                                                                                                                                                                                                  |
| `PROVIDER_TIMEOUT_MS`                | No                | `8000`                                | Hard timeout applied to every outbound provider request, in milliseconds.                                                                                                                                                                                                                                                                                                                |
| `ARENA_MAX_PLY`                      | No                | `200`                                 | Maximum number of plies a single model-versus-model match may consume before it is terminated with a non-chess completion status.                                                                                                                                                                                                                                                        |
| `ARENA_MAX_PROVIDER_CALLS`           | No                | `120`                                 | Maximum number of provider calls a single model-versus-model match may consume.                                                                                                                                                                                                                                                                                                          |

## Platform binding

| Binding           | Required | Default | What it does                                                                                                                                                                                                                 |
| ----------------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INFERENCE_GUARD` | Yes      | —       | The Durable Object namespace that holds the deployment-wide inference budget and concurrency counters. Every billable provider call is reserved against it before the call is made.                                          |
| `GAME_STATE`      | Yes      | —       | The Durable Object namespace that holds the authoritative game state. It is a **binding**, not an environment variable: it is declared in `worker/wrangler.jsonc` and resolved by the platform. It is never set as a secret. |

## Web application variable

| Variable       | Required | Default             | What it does                                                                                                                                                                                                                                                                                                             |
| -------------- | -------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_BASE_URL` | No       | Empty (same-origin) | The base URL the browser client calls for the API. Leave it empty in every deployed environment: the browser and the API are served from one origin, and a cross-origin API would need CORS and would put a provider-facing URL in front of the client. It is a build-time value for the web app, not a Worker variable. |

## Values that are not application configuration

These belong to the toolchain, not to the application. They are listed here
so that nobody goes looking for them in the Worker.

| Name                                 | Where it lives                                         | What it is                                                                                                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN` (deployment)  | GitHub environment secret (`staging` and `production`) | The Cloudflare **deployment** token used by `wrangler deploy`. Distinct from the provider credential of the same name in the Worker: the deployment token needs the Workers Scripts edit permission on the target account. |
| `CLOUDFLARE_ACCOUNT_ID` (deployment) | GitHub environment secret (`staging` and `production`) | The Cloudflare account that owns the Worker.                                                                                                                                                                               |
| `STATE_SIGNING_KEY` (rotation)       | `wrangler secret put`                                  | See above. The same name is used in the Worker and in the deployment secret store; keep them apart.                                                                                                                        |

## Rotating a secret

```sh
# From the worker/ directory, against the account that owns the Worker.
pnpm --filter @jevs-gambit/worker exec wrangler secret put STATE_SIGNING_KEY
```

`wrangler secret put` reads the value from standard input. It is never
typed into a file, never written to a shell history, and never committed.

For `STATE_SIGNING_KEY`, use the two-key rotation instead of replacing it in
place:

1. `wrangler secret put STATE_SIGNING_KEY_PREVIOUS` with the **old** key.
2. `wrangler secret put STATE_SIGNING_KEY` with the **new** key.
3. `wrangler secret put STATE_SIGNING_KEY_ID` with the new key id, and
   `STATE_SIGNING_KEY_PREVIOUS_ID` with the old one.
4. Deploy.
5. Once no session signed with the old key can still be alive, remove
   `STATE_SIGNING_KEY_PREVIOUS` and `STATE_SIGNING_KEY_PREVIOUS_ID`.

Rotating a **provider** credential is simpler: put the new value and deploy.
The old credential can be revoked as soon as the new deployment is live.
