# Architecture Decision Log

Each entry records a decision, its reason, and its consequences. New decisions
are appended. Existing entries are not rewritten — they are superseded by
adding a new entry that references the old one.

---

## ADR-001 — Server owns the rules; the browser never supplies legal moves

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** The browser runs its own `chess.js` instance purely for optimistic
UX. The server runs a completely separate, authoritative `chess.js` instance
and re-derives the legal move set from server-side state. The browser's
`legalMoves` array is never trusted, and is never transmitted to a provider.

**Reason.** A model that can only choose from a server-generated candidate set
is structurally incapable of producing an illegal move. This is the core
security and correctness property of the product.

**Consequences.** Chess rules are computed twice. That cost is measured (target
p95 ≤ 5 ms for `chess.js` validation) and accepted.

---

## ADR-002 — Durable Object holds authoritative game state

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** Each game is owned by a Cloudflare Durable Object. The Durable
Object holds the move history, the branch tree, the last decision distribution
and the idempotency records. The client holds a signed **session token** that
binds `(gameId, branchId, sessionId, expiry)` and names the key that signed it.

**Reason.** An HMAC-signed state token is tamper-evident but says nothing about
replay or concurrency. Two concurrent identical requests would both be
"validly signed" and could both trigger a billable provider call. Atomic
turn reservation and idempotency require a single serialisation point; a
Durable Object provides that with one round trip.

**Consequences.** The server is stateful, but only per game, and a game is
short-lived. No relational database is needed for the MVP. The signing key is
still required: it binds the session to the game and allows key rotation.

---

## ADR-003 — A provider may only return a candidate identifier

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** A provider returns the `id` of exactly one candidate from the
server-generated set. The server looks the identifier up in a `Map` built from
that set, and applies the _looked-up_ move — never a move reconstructed from
provider-supplied coordinates. If the identifier is not in the map the request
fails closed with `invalid-provider-selection`. The server never substitutes a
random or heuristic move and reports it as the model's decision.

**Reason.** This makes "Jev chose an illegal move" structurally impossible
rather than merely unlikely, and keeps the failure honest: a provider that
misbehaves produces an error the user can see, not a fake decision.

**Consequences.** Provider adapters must translate provider-specific option
names into candidate identifiers, and reject anything they cannot map.

---

## ADR-004 — Signed session tokens carry a key identifier for rotation

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** Session tokens are HMAC-SHA256 signed with Web Crypto and carry a
key identifier (`kid`) in their header. The server accepts the current key and
one previous key, so a rotation does not invalidate every live session at once.

**Reason.** Key rotation is a documented requirement; a token format that
cannot express which key signed it makes rotation a breaking change.

**Consequences.** Two signing keys must be configured to support rotation.
Tokens carry `{v, kid, payload, sig}`.

---

## ADR-005 — Provider wire formats never reach chess-core

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** `packages/chess-core` and the board renderer know nothing about
providers. Every provider implements `DecisionAdapter` from
`@jevs-gambit/contracts` and returns a normalised `DecisionResult`. ESLint
import boundaries enforce this.

**Reason.** OpenAI returns `probabilities` as an array of `{value, probability}`;
TypeSafe and Cloudflare return an object keyed by option name. If that
difference leaked into the rules engine, adding a provider would mean editing
the core.

**Consequences.** Each adapter owns translation and validation of its own wire
format, including its own error taxonomy.

---

## ADR-006 — Cloudflare Workers is the deployment target

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** The API runs on Cloudflare Workers; the static client is served
from the same origin through Workers static assets. Durable Objects back the
authoritative game state.

**Reason.** The API is a single same-origin endpoint with no long-running
server, and Clef-flash is a first-class Workers AI model. Same-origin
deployment removes CORS and CSRF surface entirely and makes the "no API key in
the browser" property structural rather than conventional.

**Consequences.** The worker's core is written runtime-agnostically
(`createApp(env).fetch(...)`) so it can be unit-tested in Node as well as under
`workerd`.

---

## ADR-007 — BYOK credentials are held in volatile memory only

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** A visitor's own provider key is accepted in the request body of a
single request, used for that one outbound call, and discarded. It is never
written to storage, never logged, never returned to the client, never written
to telemetry, and never included in an error message.

**Reason.** A browser-based key entry necessarily puts the key in the
visitor's own browser process temporarily. The honest claim is therefore not
"the key never touches the frontend" but "the key is transient, never
persisted, and never reaches the server's logs or storage".

**Consequences.** The credential travels in the request body rather than a
header, because body fields are easier to exclude from access logs. The
application-owned credentials remain the default path and are the only ones
used for sponsored play.

---

## ADR-008 — TypeScript 5.9, Vitest 4, Vite 7, Phaser 4.2, ESLint 9

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** Pin the current, mutually compatible toolchain rather than the
newest of each.

**Reason.** `typescript-eslint@8.72` declares `typescript >=4.8.4 <6.1.0`, so
TypeScript 7 cannot be used. `@cloudflare/vitest-pool-workers@0.23` declares
`vitest ^4.1.0`, so Vitest 5 cannot be used. Vite 7 is the conservative choice
within Vitest 4's supported range. Phaser 4.2.1 ships local agent skill files
including a v3→v4 migration guide, which removes the main risk of adopting it.

**Consequences.** `pnpm-lock.yaml` is committed and `pnpm install
--frozen-lockfile` is the CI entry point.

---

## ADR-009 — pnpm 12 stores workspace settings in `pnpm-workspace.yaml`

**Date:** 2026-10-21
**Status:** Accepted

**Decision.** Build-script permissions live in `pnpm-workspace.yaml` under
`allowBuilds`, not in the root `package.json` `pnpm` field.

**Reason.** pnpm 12 no longer reads the `pnpm` field in `package.json`; the
setting was silently ignored and `pnpm install` failed with
`ERR_PNPM_IGNORED_BUILDS`.

**Consequences.** `esbuild`, `workerd` and `@scarf/scarf` are explicitly
allowed to run install scripts. `minimumReleaseAge` is set to 1440 minutes as a
supply-chain guard.
