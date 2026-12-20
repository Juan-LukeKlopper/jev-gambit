# Deploying Jev's Gambit

Jev's Gambit is one Cloudflare Worker. It serves the built browser client as
static assets **and** answers the `/api/...` requests from the same origin.
There is no second service, no origin to configure, and no CORS.

- [STATIC_BYOK.md](STATIC_BYOK.md) describes the zero-cost static BYOK
  deployment (browser-only rules plus one keyless nginx relay, no Worker and
  no owner keys). The rest of this document describes the Worker deployment.

```
                      ┌───────────────────────────────────────────────┐
   browser ──────────▶│  Worker "jevs-gambit"                         │
   (same origin)      │   ├── /                      → assets         │
                      │   ├── /api/...                 → the API        │
                      │   ├── GAME_STATE             → Durable Object │
                      │   ├── INFERENCE_GUARD        → Durable Object │
                      │   ├── CREATE_GAME_LIMITER    → Durable Object │
                      │   └── CREATE_GAME_RATE_LIMIT → rate limit     │
                      └───────────────────────────────────────────────┘
```

## Contents

- [Prerequisites](#prerequisites)
- [One-time setup](#one-time-setup)
- [The Durable Object migration](#the-durable-object-migration)
- [Secrets](#secrets)
- [Deploying](#deploying)
- [The release workflow](#the-release-workflow)
- [GitHub environments: what to configure, and where](#github-environments-what-to-configure-and-where)
- [Local versus production](#local-versus-production)
- [Static BYOK build for a minimal deployment](#static-byok-build-for-a-minimal-deployment)
- [Public BYOK-only launch checklist](#public-byok-only-launch-checklist)
- [Rollback](#rollback)
- [Troubleshooting](#troubleshooting)

## Prerequisites

| Tool                   | Version                                           | Why                                                                                 |
| ---------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Node                   | 22.18 or newer (`engines.node` in `package.json`) | The build, tooling and test suites (native TypeScript execution)                    |
| pnpm                   | 12.14.0 (read from the `packageManager` field)    | The workspace package manager                                                       |
| Cloudflare account     | Any plan                                          | Workers, Durable Objects, and static assets. The free plan is enough for this game. |
| A Cloudflare API token | -                                                 | Only for CI. It needs `Account → Workers Scripts → Edit`.                           |

```sh
corepack enable          # if your Node does not already provide pnpm
pnpm install --frozen-lockfile
```

Locally, authenticate once:

```sh
pnpm --filter @jevs-gambit/worker exec wrangler login
```

`wrangler login` opens a browser and stores an OAuth credential in
`~/.config/.wrangler`. CI never uses it; CI uses an API token instead.

## One-time setup

1. **Create the account.** Sign in at <https://dash.cloudflare.com>, then
   choose a Workers plan. A workers.dev subdomain is assigned to the account;
   the Worker is reachable at `https://<worker-name>.<subdomain>.workers.dev`
   until a custom domain is attached.

2. **Choose the Worker name.** `worker/wrangler.jsonc` sets
   `"name": "jevs-gambit"`. The staging deployment overrides it with
   `--name` so that staging and production are two different Workers in the
   same account and can never overwrite one another.

3. **Attach a domain (optional).** Workers → the Worker → Settings →
   Domains & Routes → add a custom domain. Nothing else changes: the Worker
   already serves both the assets and the API, so the domain points at
   everything.

4. **Set the secrets** - at minimum `STATE_SIGNING_KEY`, which is required
   even for a mock/BYOK-only deployment. See [Secrets](#secrets).

5. **Deploy once**, from the repository root:

   ```sh
   pnpm --filter @jevs-gambit/worker exec wrangler secret put STATE_SIGNING_KEY
   pnpm build
   pnpm --filter @jevs-gambit/worker exec wrangler deploy
   ```

   `STATE_SIGNING_KEY` must be at least 32 characters of entropy and must be
   set before the deployment serves its first request; without it game-state
   creation fails with a server error. The first deployment applies the
   Durable Object migration (below) and creates the Worker.

## The Durable Object migration

`worker/wrangler.jsonc` declares three Durable Object classes, and one
migration for each of them:

```jsonc
"durable_objects": {
  "bindings": [
    { "name": "GAME_STATE", "class_name": "GameSession" },
    { "name": "INFERENCE_GUARD", "class_name": "InferenceGuard" },
    { "name": "CREATE_GAME_LIMITER", "class_name": "CreateGameLimiter" }
  ]
},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["GameSession"] },
  { "tag": "v2", "new_sqlite_classes": ["InferenceGuard"] },
  { "tag": "v3", "new_sqlite_classes": ["CreateGameLimiter"] }
]
```

The same file declares one **platform rate-limit binding**,
`CREATE_GAME_RATE_LIMIT`. It is not a Durable Object, it needs no migration,
and Cloudflare creates it with the Worker:

```jsonc
"ratelimits": [
  {
    "name": "CREATE_GAME_RATE_LIMIT",
    "namespace_id": "1001",
    "simple": { "limit": 1000, "period": 60 }
  }
]
```

What that means in practice:

- The **first** deployment applies every migration. Cloudflare creates the
  SQLite-backed Durable Object namespaces and their bindings.
- A deployment that predates a class does not have its binding. The Worker
  tolerates a missing binding, but the control it provides is then gone, and
  the two directions are opposite: `GAME_STATE` is the authoritative game
  state and must never be missing, `INFERENCE_GUARD` **fails closed** (a
  billable provider call is refused without it), and `CREATE_GAME_LIMITER`
  **fails open** (anonymous game creation is then unbounded). See
  [ENVIRONMENT.md](ENVIRONMENT.md#when-a-binding-is-missing).
- The `tag` is a permanent, ordered marker. **Never edit, reorder or remove
  it.** A changed migration list makes the deployed Worker un-deployable,
  because Cloudflare can no longer tell which migrations have been applied.
- To change the storage backend of an existing class, add a **new** entry
  with a new tag (`v4`, `v5`, ...) rather than editing `v1`. Each Durable
  Object class may be migrated only once, and the tags must be unique and
  increasing.
- The Durable Object holds the authoritative game state. A rollback does not
  roll it back: see [ROLLBACK.md](ROLLBACK.md) for what a rollback does and
  does not undo.

## Secrets

Application-owned credentials are **Worker secrets**. They are stored
encrypted by Cloudflare, are never in the repository, and are never in the
browser bundle.

```sh
# From the repository root. wrangler secret put reads the value from stdin.
pnpm --filter @jevs-gambit/worker exec wrangler secret put STATE_SIGNING_KEY
pnpm --filter @jevs-gambit/worker exec wrangler secret put TYPESAFE_API_KEY
```

Generate a signing key with:

```sh
node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"
```

Rules:

- **Never** put a secret in `worker/wrangler.jsonc`. That file is in git.
  The `vars` block holds non-secret values only (`STATE_SIGNING_KEY_ID`).
- **Never** put a secret in `.env` and commit it. `.env` is git-ignored;
  `.env.example` is the committed template and holds placeholder defaults
  only, never a real value.
- **Never** expose a provider key to the browser. If a credential has to
  reach a browser, the design is wrong: the Worker is the only thing that
  talks to a provider.
- Every secret that is set is listed in
  [ENVIRONMENT.md](ENVIRONMENT.md), with what it is for and how to rotate
  it.
- The settings that are **not** secrets - the abuse budgets, the create-game
  bounds, and the turn-recovery switch - are in the same document. They are
  ordinary configuration: put them in the Worker's secret store or in
  `vars`, never in the repository.

Which secrets the deployment needs:

| Secret                  | Required | Notes                                                                                                                                     |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `STATE_SIGNING_KEY`     | Yes      | At least 32 characters of entropy. Required even for a mock/BYOK-only deployment. Rotating it invalidates every live session.             |
| `TYPESAFE_API_KEY`      | No       | Operator key for the TypeSafe provider. Without it, the mock demo and visitors' BYOK options still work; no operator inference is billed. |
| `OPENAI_API_KEY`        | No       | Only if the OpenAI provider is enabled. Treatment is the same as the TypeSafe key.                                                        |
| `CLOUDFLARE_API_TOKEN`  | No       | The _provider_ credential for the Clef provider - not the deployment token.                                                               |
| `CLOUDFLARE_ACCOUNT_ID` | No       | The account that owns the model used by the Cloudflare provider.                                                                          |

### BYOK-only deployment

A BYOK-only deployment sets only `STATE_SIGNING_KEY` and leaves every provider
credential unset. It still serves the deterministic mock demo and the "Use my
own ... key" BYOK options on the landing screen. Keep
`SPONSORED_INFERENCE_ENABLED` off (`false`, the default) so the deployment
spends nothing; visitors enter their key on the landing screen and it stays in
memory only (never persisted, logged or placed in a URL, cleared on reload).
See [ENVIRONMENT.md](ENVIRONMENT.md#byok-only-deployment).

## Deploying

### By hand

```sh
pnpm install --frozen-lockfile
pnpm --filter @jevs-gambit/worker exec wrangler secret put STATE_SIGNING_KEY
pnpm build
pnpm --filter @jevs-gambit/worker exec wrangler deploy
```

`STATE_SIGNING_KEY` is a required Worker secret; set it before the first
deploy. Running `wrangler secret put` again overwrites the stored value, so
use it deliberately when rotating (see [ENVIRONMENT.md](ENVIRONMENT.md#rotating-a-secret)).
`pnpm build` must run first: `worker/wrangler.jsonc` points the assets binding
at `../apps/web/dist`, and `wrangler deploy` fails if that directory does not
exist.

Check the deployment before you trust it:

```sh
bash scripts/smoke-test.sh https://<worker-name>.<subdomain>.workers.dev
```

### Security headers

The built static assets ship `apps/web/public/_headers` (copied to
`apps/web/dist/_headers`), which Cloudflare's static-asset layer applies to
the page and its assets. The Worker applies the same set - CSP, HSTS,
`X-Content-Type-Options`, frame and referrer protections, COOP/CORP and
Permissions-Policy - to every `/api/...` response. Cloudflare does not apply
`_headers` rules to responses built by Worker code, so keep both lists in
sync; `tests/e2e/security.spec.ts` asserts the page, assets and API carry the
headers and that the CSP values match.

### With the release workflow

Pushing a `v*` tag runs [`.github/workflows/release.yml`](../../.github/workflows/release.yml),
which builds the payload, verifies it by content hash, deploys it to
staging, smoke-tests staging, and - after a human approves the `production`
environment - deploys and smoke-tests production.

```sh
git tag -a v0.1.0 -m 'First release'
git push origin v0.1.0
```

The workflow refuses to release anything that is not a `vMAJOR.MINOR.PATCH`
tag. It never deploys from a branch.

## GitHub environments: what to configure, and where

The release workflow uses two GitHub environments, `staging` and `production`.
Create them under **Settings → Environments**.

### `staging`

| What               | Where                   | Value                                                                                              |
| ------------------ | ----------------------- | -------------------------------------------------------------------------------------------------- |
| Secret             | `CLOUDFLARE_API_TOKEN`  | A Cloudflare API token with `Account → Workers Scripts → Edit` for the target account.             |
| Secret             | `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account id.                                                                         |
| Secret             | `STATE_SIGNING_KEY`     | A signing key of at least 32 characters for staging. Generate one; do not reuse production's.      |
| Variable           | `STAGING_BASE_URL`      | The URL staging is served from, for example `https://jevs-gambit-staging.<subdomain>.workers.dev`. |
| Variable           | `STAGING_WORKER_NAME`   | The Worker name for staging. Defaults to `jevs-gambit-staging`.                                    |
| Required reviewers | -                       | None. Staging deploys without a human.                                                             |

### `production`

| What               | Where                    | Value                                                                                                                                       |
| ------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret             | `CLOUDFLARE_API_TOKEN`   | A Cloudflare API token with `Account → Workers Scripts → Edit`. **A different token from staging**, if you can: it limits the blast radius. |
| Secret             | `CLOUDFLARE_ACCOUNT_ID`  | The Cloudflare account id.                                                                                                                  |
| Secret             | `STATE_SIGNING_KEY`      | A signing key of at least 32 characters for production. **A different key from staging.**                                                   |
| Variable           | `PRODUCTION_BASE_URL`    | The URL production is served from, for example `https://jevs-gambit.<subdomain>.workers.dev`.                                               |
| Variable           | `PRODUCTION_WORKER_NAME` | The Worker name for production. Defaults to `jevs-gambit`.                                                                                  |
| Required reviewers | -                        | **At least one reviewer.** This is the manual approval gate.                                                                                |

### Turning on the approval gate - exact steps

Without this, the `production` environment deploys without waiting for a
human, and the gate in the workflow is decoration.

1. Open the repository on GitHub → **Settings**.
2. In the left-hand column choose **Environments**.
3. Click **New environment**, type `production`, and click **Create
   environment**. (The `staging` environment is created the same way, but it
   does not need reviewers.)
4. Still on `production`, open **Deployment protection rules** →
   **Required reviewers**.
5. Click **Add required reviewer** and select a user or a team. GitHub
   refuses to let a user approve their own deployment, so pick someone
   other than the person who pushes the tag - or, if you are the only
   maintainer, accept that a tag you push waits for your own approval in a
   second session.
6. Leave **Prevent self-review** enabled if it is offered.
7. Optionally enable **Wait timer** (for example 5 minutes) so that an
   accidental deployment can be cancelled by a second reviewer.
8. Click **Save protection rules**.

GitHub now pauses the `deploy-production` job of the release workflow at the
point where it declares `environment: production`, and shows
"Waiting for approval to deploy to production" in the run summary.

## Local versus production

|                                 | Local (`scripts/dev.sh`)                        | Local single origin (`scripts/e2e-server.sh`) | Staging / production                            |
| ------------------------------- | ----------------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| Origins                         | Two: Vite on `:5173`, Worker on `:8788`         | One: Worker on one port                       | One: Worker on one port                         |
| How the browser reaches the API | Vite proxies `/api` to `127.0.0.1:8788`         | Same origin, the Worker serves both           | Same origin, the Worker serves both             |
| Static assets                   | Vite serves them from source, with hot reload   | The built `apps/web/dist`                     | The built `apps/web/dist`                       |
| Durable Object                  | Local Miniflare, local storage, lost on restart | Local Miniflare                               | Cloudflare Durable Objects, durable             |
| Secrets                         | `.env` or `worker/.dev.vars` (git-ignored)      | The same                                      | The Worker's encrypted secret store             |
| Provider                        | The mock provider unless a key is set           | The mock provider unless a key is set         | The real provider, or the mock if no key is set |
| TLS                             | None                                            | None                                          | Yes, terminated by Cloudflare                   |
| Deploying                       | Nothing to deploy                               | Nothing to deploy                             | `wrangler deploy`, or the release workflow      |

What is identical everywhere: the rules engine, the candidate-identifier
protocol, the server-side re-validation of every model answer, and the
signed-session format. What differs: durability, TLS, and which provider
answers.

The end-to-end suite runs against the single-origin column, because that is
the shape that ships for the Worker build.

## Static BYOK build for a minimal deployment

The public demo can also ship as a **browser-only BYOK build**: chess rules,
legal-move generation, branches, resignation, the deterministic mock and Jev
response validation all run in the page with `chess-core` and the same
structured Jev request logic. A single keyless nginx location relays only
`POST /api/jev` to `https://api.typesafe.ai/v1/systemone`, forwarding the
visitor's `Authorization` header and dropping browser headers such as
`Origin` (TypeSafe refuses browser-origin CORS preflights). The relay stores
nothing, logs nothing and holds no key. No Worker, Durable Objects or owner
credentials are deployed.

```sh
pnpm build:static   # VITE_GAMBIT_MODE=static → apps/web/dist
pnpm dev:web:static # local static build with a Vite keyless relay
```

The static build advertises Jev as BYOK (`configured: false`) and the mock as
the free demo, hides the server "keep me signed in" option, and keeps neither
credentials nor game state across reloads. The nginx template and
verification checklist live in
[STATIC_BYOK.md](STATIC_BYOK.md) and
[`deploy/nginx/jev-gambit.conf.example`](../../deploy/nginx/jev-gambit.conf.example).
The regular `pnpm build`, Worker deployment and end-to-end suite above remain
unchanged.

## Public BYOK-only launch checklist

The following checklist covers the Worker deployment shape. For the static
browser-only BYOK deployment, see the checklist in
[STATIC_BYOK.md](STATIC_BYOK.md).

The public site is intended to be **BYOK-only**: it serves the deterministic
mock demo and the "Use my own ... key" options, and holds no provider
credential of its own. Follow this checklist before exposing it on a public
domain.

### 1. Prepare the domain on Cloudflare

A Worker **Custom Domain** (for example `jev-gambit.example.com`) must belong
to a DNS zone hosted on Cloudflare. If the domain's DNS is still at another
registrar, add the zone to Cloudflare and switch the registrar's nameservers
first - and migrate any existing `A`/`AAAA`/`CNAME`/`MX`/`TXT` records so the
rest of the domain keeps working. Moving the whole zone affects every
subdomain; if that is not acceptable, use the `workers.dev` URL instead until
a zone plan is clear.

Once the zone is active:

1. Open **Workers & Pages → jevs-gambit → Settings → Domains & Routes**.
2. Choose **Add → Custom Domain**, enter the hostname, and let Cloudflare
   create the DNS record and certificate.
3. Choose the URL you will use as `PRODUCTION_BASE_URL` (the custom domain or
   `https://<worker-name>.<subdomain>.workers.dev`).

The Worker already serves both the static client and `/api/...` on that origin;
nothing else needs routing.

### 2. Configure the deployment secrets

The BYOK-only deployment needs **only** `STATE_SIGNING_KEY` in the Worker:

- Keep `TYPESAFE_API_KEY`, `OPENAI_API_KEY`, `JEV_API_KEY`,
  `CLOUDFLARE_API_TOKEN` (as a Worker provider secret), `CLOUDFLARE_ACCOUNT_ID`
  (as a Worker provider secret) and `TYPESAFE_MODEL`/`OPENAI_MODEL` **unset**.
  The deployment must advertise no configured billable provider.
- Keep `SPONSORED_INFERENCE_ENABLED` unset or `false`. Never set it to `true`
  on the public Worker.
- Never copy a local `.env` to the Worker or into GitHub. The
  `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` GitHub environment secrets
  are deployment credentials read by `wrangler`; they are not passed to the
  Worker as secrets.
- Generate a fresh `STATE_SIGNING_KEY` for each environment (staging and
  production must not reuse one) with:

  ```sh
  node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"
  ```

- If the Worker previously had provider secrets, **delete them** as well.
  `wrangler deploy --secrets-file` sets the secrets named in its file; it does
  not remove any other secret already on the Worker. Use
  `wrangler secret delete TYPESAFE_API_KEY` (and likewise for the other
  provider names) until `/api/providers` reports every billable provider as
  `configured: false`. The release smoke test refuses to pass otherwise.

### 3. Configure GitHub environments

Create `staging` and `production` under **Settings → Environments** with the
values from [GitHub environments](#github-environments-what-to-configure-and-where):

- Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STATE_SIGNING_KEY`
  (separate values for staging and production).
- Variables: `STAGING_BASE_URL`, `STAGING_WORKER_NAME`,
  `PRODUCTION_BASE_URL`, `PRODUCTION_WORKER_NAME`.
- Add at least one **required reviewer** to `production`.

### 4. Release and verify

Push a `v*` tag (or run the release workflow with the tag input). Each deploy
job runs `scripts/smoke-test.sh` with `SMOKE_REQUIRE_BYOK_ONLY=1`, which
fails the release unless:

- `/api/providers` reports `demoMode: true` and every billable provider has
  `configured: false`;
- the mock provider is configured and non-billable, and Jev is offered as a
  BYOK option;
- an owner-paid `POST /api/game` for Jev is refused with
  `provider-not-configured`;
- a mock game can be created (proving `STATE_SIGNING_KEY` and the Durable
  Object bindings work).

Verify the live URL manually as well:

```sh
bash scripts/smoke-test.sh --byok-only https://jev-gambit.example.com
curl -fsS https://jev-gambit.example.com/api/providers
```

On the landing screen you should see the free deterministic mock plus the
BYOK options, and **not** an operator-paid real provider. In a browser test
with a dummy key, confirm the key field clears on submit and does not appear
in local/session storage, the URL, or the console. Do not use a real provider
key for this check.

### 5. Local development stays local

The laptop/phone test instance may use an operator key in a git-ignored `.env`
for convenience. That file is **never** deployed, copied into a GitHub secret
or used by the release workflow. If you need to test BYOK-only locally, start
the Worker with no provider env vars and set `SPONSORED_INFERENCE_ENABLED` off
(or unset), then run the `--byok-only` smoke test against it.

The repository's own guards for this contract are
`node scripts/check-byok-release.ts` (CI and release build) and the
`--byok-only` smoke gate.

## Rollback

See [ROLLBACK.md](ROLLBACK.md). The short version: Cloudflare keeps the
previous version of the Worker, so a rollback is `wrangler rollback` - or the
`rollback` subcommand of `wrangler versions` - and it takes seconds.

## Troubleshooting

| Symptom                                                                          | Likely cause                                                             | What to do                                                                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `The directory specified by the "assets.directory" field ... does not exist`     | `pnpm build` was not run                                                 | Run `pnpm build` before deploying.                                                                                  |
| `wrangler deploy` asks for a login                                               | No credential on this machine                                            | `wrangler login`, or export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.                                     |
| The deployment succeeds but the page is a 404                                    | The Worker is not forwarding non-`/api` requests to the `ASSETS` binding | Check the Worker's fetch handler: everything that is not `/api/...` must be served from `env.ASSETS`.               |
| The API answers `404`                                                            | The API routes are not implemented yet, or the path is wrong             | `bash scripts/smoke-test.sh <url>` reports which path it probed.                                                    |
| `STATE_SIGNING_KEY` errors                                                       | The secret was never set, or is shorter than 32 characters               | `wrangler secret put STATE_SIGNING_KEY`.                                                                            |
| The game behaves as if the provider were absent                                  | No provider credential is set, so the mock provider is answering         | That is the designed demo mode. Set `TYPESAFE_API_KEY` for a local sponsored test, or leave it unset for BYOK-only. |
| The release failed with `not advertising the expected BYOK + mock configuration` | A provider credential or sponsored-inference flag reached the deployment | Remove provider secrets from the Worker and unset `SPONSORED_INFERENCE_ENABLED`; redeploy.                          |
| The custom domain fails to attach                                                | The domain's DNS zone is not hosted on Cloudflare                        | Add the zone to Cloudflare and update nameservers, or use the `workers.dev` URL.                                    |
