# Static BYOK deployment

The public demo can be served as **static files plus one tiny keyless relay**,
with no Worker, no Durable Objects and no owner provider credentials:

```
browser (static page from nginx)
  ├── rules, legal moves, branches, game state, mock → chess-core in the page
  ├── visitor's Jev key → memory-only vault (never storage, URLs or logs)
  └── POST /api/jev (+ Authorization) → nginx keyless relay
                                          → https://api.typesafe.ai/v1/systemone
```

## What runs where

| Concern               | Static BYOK build                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Legal moves and rules | `packages/chess-core` runs in the browser; the state lives for the page's lifetime only                               |
| Deterministic mock    | Browser JS; no network or credential                                                                                  |
| Jev prompt            | Browser builds the same structured state/criteria choice question the Worker sends                                    |
| Jev choice            | Browser validates the returned move id against the legal move id set it offered, then applies the looked-up move      |
| Jev request transport | Same-origin `POST /api/jev`; the relay is required because TypeSafe rejects browser-origin CORS preflights            |
| Keyless relay         | nginx forwards only `Authorization`, `Content-Type` and `Accept`; it holds no key, does no logging and stores nothing |
| Credentials           | Visitor's Jev key stays in memory only, sent only in the relay request's `Authorization` header; cleared on reload    |
| Persistence           | None: the static build skips localStorage/session storage game persistence and hides "keep me signed in"              |
| Owner provider keys   | Never present. No `TYPESAFE_API_KEY`, no `SPONSORED_INFERENCE_ENABLED`, no `.env` deployed                            |
| Offered providers     | Jev (BYOK, `configured: false`, `billable: true`) and Mock (deterministic, free); `demoMode: true`                    |

The build trades server-authoritative rules for zero-cost hosting. A visitor
who edits the browser JS can change their own local game; that is accepted
because this is a public demo, not a competition or anti-cheat boundary. Jev
is still only offered the JS-generated legal move identifiers, and an answer
that is not one of those identifiers is refused without applying a move.

The free mock works with no network. Jev requires the visitor's own key and a
working `/api/jev` relay.

## Build and local development

```sh
pnpm install --frozen-lockfile
pnpm build:static          # VITE_GAMBIT_MODE=static → apps/web/dist
```

Local development with the Vite keyless relay (same request stripping as
nginx):

```sh
pnpm dev:web:static        # http://127.0.0.1:5173, /api/jev proxied to TypeSafe
```

The regular `pnpm build` / `pnpm dev` remain the Worker-backed server build.
Never copy a local `.env` into the static web root or commit one.

## Deploy behind nginx

1. Build the static bundle: `pnpm build:static`.
2. Copy **only** the contents of `apps/web/dist` to the web root (for example
   `/srv/jev-gambit/www`). Do not copy `.env`, certificates, source tree or
   secrets.
3. Install the nginx server block from
   [`deploy/nginx/jev-gambit.conf.example`](../../deploy/nginx/jev-gambit.conf.example),
   replacing `__DOMAIN__`, `__WEB_ROOT__`, `__TLS_CERT__` and `__TLS_KEY__`.
   Add it as a new site and symlink it into `sites-enabled`; do not edit
   existing site or catch-all blocks.
4. Validate and reload nginx:

   ```sh
   nginx -t && systemctl reload nginx
   ```

5. Verify the existing sites on the server still answer as before.

The example config carries the same security headers as
`apps/web/public/_headers`, denies `/_headers`, caches content-hashed
`/assets/`, and restricts the relay to exact `POST /api/jev`.

## Public verification checklist

- [ ] `https://<domain>/` serves the app over HTTPS with the CSP and all
      security headers (`content-security-policy`, `x-content-type-options`,
      `x-frame-options`, `referrer-policy`, `permissions-policy`,
      `cross-origin-opener-policy`, `cross-origin-resource-policy`,
      `strict-transport-security`).
- [ ] The landing screen offers only "Use my own Jev (TypeSafe) key" and the
      free deterministic mock; no operator-paid provider is advertised, and
      the "keep me signed in" option is hidden.
- [ ] Mock game play works with zero network requests beyond the static page
      and zero console/page errors; moves, timeline alternatives, branching
      and resignation use local chess-core.
- [ ] Entering a throwaway dummy Jev key clears the field on submit, leaves the
      key out of localStorage, sessionStorage, the URL and the DOM/console
      output, and a move through `/api/jev` gets a provider refusal without
      committing a move.
- [ ] `GET /api/jev` and `OPTIONS /api/jev` return `405`; the relay does not
      appear in the nginx access log.
- [ ] Reloading returns to the landing screen (no saved game or key).
- [ ] Existing applications and DNS on the host are unchanged.

Do not use a real provider key for the public smoke check; a real Jev key is
only needed for a local laptop/phone session if you want to verify the full
live decision path.
