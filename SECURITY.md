# Security policy

Jev's Gambit is a chess game with a server-owned rules engine and an optional
bring-your-own-key (BYOK) path to paid model providers. We take the handling
of visitor credentials, game sessions and the legal-move invariant seriously.

## Reporting a vulnerability

**Please do not open a public issue for a suspected vulnerability.** Public
issues are visible to everyone, and a report can contain details that make an
attack easier.

Use GitHub's private vulnerability reporting for this repository:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability** (GitHub Advisory Database / private
   advisory).
3. Describe the issue, the affected commit or version, and minimal steps to
   reproduce.

If private reporting is not available on the repository, open a minimal
public issue asking the maintainers to enable a private channel **without
including exploit details, credentials or session tokens**.

### Never include live secrets

A report, screenshot, log or reproduction must not contain:

- a real provider API key or account identifier;
- `STATE_SIGNING_KEY` or any other signing secret;
- a live session token, `Authorization` header or signed game-state value;
- a Cloudflare API token, `.env` contents or `wrangler secret` output.

If a credential may already have been exposed, treat it as compromised and
revoke/rotate it with the provider or deployment owner first.

## What is in scope

- Bypassing the server-owned rules: making an illegal move, making a move the
  provider was not offered, or changing a game's provider after creation.
- Authentication or authorisation bypass: forging, replaying across scope, or
  otherwise misusing a signed game-session token.
- Exposing or mishandling a visitor's BYOK key: logging it, persisting it in
  browser or server storage, returning it in a response, placing it in a URL,
  or forwarding it to a provider other than the one it was supplied for.
- Enabling owner-sponsored inference, or causing a deployment to spend money,
  when `SPONSORED_INFERENCE_ENABLED` is off.
- Prompt/response injection that escapes candidate validation, leaks server
  internals, or turns provider-controlled text into an XSS or secret-exfil
  channel.
- Request validation, origin/CORS, CSP/security-header, rate-limit or
  idempotency weaknesses.
- Supply-chain or release-pipeline weaknesses that could deploy a credential
  or a non-BYOK configuration.

Out of scope: the quality of a provider's chess moves, provider-side outages
or pricing, and volumetric denial-of-service traffic against a hosted
deployment (please report those to the hosting provider).

## Key-handling promises

The project is designed so that:

- A visitor's key is held in browser memory only: it is never written to
  `localStorage`/`sessionStorage`, never placed in a URL, never logged, and is
  cleared on reload. The landing field is emptied as soon as the key is
  accepted.
- The Worker keeps a visitor key in volatile memory for one request only and
  uses it only for the provider it was supplied for. It is never logged,
  persisted, returned, or included in provider error text.
- The public deployment is BYOK-only: release checks
  (`scripts/check-byok-release.ts` and `scripts/smoke-test.sh --byok-only`)
  fail if a provider credential or sponsored-inference flag reaches it.
- Sponsored inference is off by default. An operator-owned credential is only
  for local development or an explicitly sponsored deployment.

## Supported versions

| Version                          | Supported        |
| -------------------------------- | ---------------- |
| `main` / latest `v0.1.x` release | Yes              |
| Older commits/tags               | Best effort only |

## Disclosure

We aim to acknowledge a report within a few days, agree on a remediation
plan, and credit reporters who want credit once a fix is released. Please
allow time for a fix before public disclosure.
