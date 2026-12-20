# Phase 1 - Independent Security Review

**Reviewer:** Independent Reviewer (subagent), not the author of the code under review.
**Date:** 2026-10-22
**Scope:** `worker/src/**`, `packages/contracts/**`, `packages/chess-core/**`, `apps/web/**`, `worker/wrangler.jsonc`, `.github/**`, `scripts/**`, `docs/deployment/**`.
**Tree reviewed at:** `e7e16b1` ("fix: correct game-over handling and session token semantics; add the Worker"), plus concurrent uncommitted work in `tests/integration/**` by another agent.

## Decision

**REJECTED**

One CRITICAL and two HIGH defects remain open. Each is reproducible against the integrated
code, and two of the three contradict invariants the code's own comments and the ADR log assert
are guaranteed. The Phase 1 exit criterion "the server owns the rules and cannot be made to spend
money it was not given" is not met by the code as it stands.

| Severity | Count | IDs                 |
| -------- | ----- | ------------------- |
| CRITICAL | 1     | SEC-001             |
| HIGH     | 2     | SEC-002, SEC-003    |
| MEDIUM   | 5     | SEC-004 ... SEC-008 |
| LOW      | 4     | SEC-009 ... SEC-012 |

---

## How the review was performed

Everything below was executed against the real code. No source file was modified; the scratch
tests written for this review were removed afterwards (`git status` shows only another agent's
concurrent changes to `tests/integration/**`).

```
cd ~/jev_gambit
pnpm exec vitest run --project unit          # 29 files, 279 tests - PASS
pnpm exec vitest run --project integration   #  7 files,  23 tests - PASS
pnpm exec vitest run --project security      #  8 files,  39 tests - PASS
pnpm exec vitest run --project unit --project integration --project security
                                           # 45 files, 348 passed | 2 expected fail
pnpm exec eslint .                          # exit 0
pnpm exec tsc -p worker/tsconfig.json --noEmit   # exit 0
pnpm test:e2e                               # 33 passed (2.0m)
```

Scratch attack suites were written for this review and removed afterwards. Copies are kept at
`/tmp/opencode/jev-review-scratch/`. They reproduce as follows (the config must live inside the
repository, because the Cloudflare Workers Vitest plugin is ESM-only and is externalised when
the config is outside the project):

```bash
cd ~/jev_gambit
cp -R /tmp/opencode/jev-review-scratch .review-scratch
pnpm exec vitest run --config .review-scratch/vitest.review-node.config.ts   # 10 tests
pnpm exec vitest run --config .review-scratch/vitest.review-http.config.ts   #  8 tests
rm -rf .review-scratch
```

The `review-node` suite drives `handleGameSessionRequest` with the real `MemoryGameStore`, the
real `SigningKeyring` and the **real** `createProviderRegistry` with a stub `fetch`, so the
outbound HTTP request (URL, `Authorization` header, body) is observable. The `review-http` suite
drives the real Worker through `SELF.fetch` inside the real Workers runtime. Test names in the
evidence below are `T1`-`T8` (node) and `H1`-`H7` (http).

---

## Findings

### SEC-001 - CRITICAL - `POST /api/game` is unauthenticated and gives an anonymous caller unbounded billable inference

**Files / locations**

- `worker/src/routes/game.ts` - `createGameRoute()`, lines 24-42. The route never calls
  `verifySession`; the payload it forwards (`{requestId, gameId, provider, humanColor, credential}`)
  contains no credential of any kind that would authenticate the caller.
- `worker/src/game/handler.ts` - `handleCreate()` lines 139-193 and `playOpeningMove()` lines
  202-309. `playOpeningMove` calls the provider at line 265 when `humanColor === 'black'`.
- `worker/src/game/handler.ts` line 171 - `budget: initialBudgetState(now)`: the billable-request
  budget lives **inside the game state**, i.e. per Durable Object, i.e. per game.
- `worker/src/game/state.ts` line 110 - `readonly budget: BudgetState` on `GameState`.
- `worker/src/security/budget.ts` - `evaluateBudget()`; there is no deployment-wide, per-visitor
  or per-IP budget anywhere in the codebase.
- `worker/wrangler.jsonc` - no Cloudflare rate-limiting binding; `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS`
  is declared in `worker/src/env.ts` line 35 but read nowhere (see SEC-006).

**Reproduction procedure**

Against a deployed Worker with `TYPESAFE_API_KEY` set:

```bash
for i in $(seq 1 100); do
  curl -sS -X POST https://<host>/api/game \
    -H 'content-type: application/json' \
    -d '{"provider":"jev","humanColor":"black"}' > /dev/null
done
```

No session token, no cookie, no idempotency key, no `Origin` header required. Each request is a
new Durable Object with a fresh budget of 60.

Scratch proof (real registry, stubbed upstream, `SESSION_PAID_REQUEST_BUDGET=1`):

```
T1 evidence: one unauthenticated create produced 1 outbound provider call(s)
T1 outbound url: https://api.typesafe.ai/v1/systemone
T1 outbound authorization header: Bearer application-owned-typesafe-key
T1b evidence: 5 unauthenticated creates produced 5 billable provider calls
```

HTTP proof against the real Worker in the Workers runtime:

```
H1 evidence: status = 200
H1 evidence: provider telemetry lines = ["{\"event\":\"provider_call\",\"provider\":\"mock\",...}",
  "{\"event\":\"game_created\",...}", "{\"event\":\"request\",...}"]
H1b evidence: statuses = [200,200,200,200] provider calls = 4
```

**Expected behaviour**

An anonymous caller must not be able to cause the deployment to spend money. Either the create
endpoint requires a credential that carries a quota, or the quota is bound to something the
caller cannot mint (a visitor identifier, an IP, a signed session), and the budget must survive
across the games one visitor creates.

**Actual behaviour**

`POST /api/game` is completely unauthenticated, `humanColor: "black"` makes it call the provider
with the **application-owned** `TYPESAFE_API_KEY`, and the per-session budget is stored per game,
so creating a new game resets it. The per-session budget therefore bounds nothing at the
deployment level: `N` anonymous requests cause `N` paid upstream calls. Each request also creates
a new Durable Object instance, which is an unbounded platform-resource cost as well.

The existing security suite does not catch this because it runs with
`SESSION_PAID_REQUEST_BUDGET: '0'` (`vitest.security.config.ts` line 34); with a zero budget the
request is refused at the budget check and the test passes - but it proves only that the _zero_
budget is enforced, not that a _non-zero_ budget bounds anything.

**Supporting evidence**

See the reproduction output above. Additionally, `worker/src/game/handler.ts` line 484
(`reserveBudget`) is the only budget check on the move path and it reads
`current.budget` - the game's own budget.

**Recommended remediation**

1. Make the quota bound to something the caller cannot mint. Either (a) require a session for
   `POST /api/game` and derive the budget from a visitor-scoped identity, or (b) add a
   deployment-wide budget (e.g. a Durable Object per visitor-cookie or a Cloudflare rate-limiting
   binding) that is _not_ re-initialised by creating a game.
2. Until that exists, refuse `POST /api/game` for a billable provider unless the deployment
   explicitly opts in (`ALLOW_SPONSORED_PLAY`), and make the default demo-only.
3. Make `humanColor: 'black'` (the opening move) consume the _same_ quota as any other turn -
   today it is a free provider call from an unauthenticated endpoint.
4. Delete the orphaned Durable Object when the opening provider call fails (see SEC-013), or do
   not create the Durable Object until the opening move has succeeded.

**Verification test**

A test that creates `N+1` games in a row with `humanColor: 'black'`, `SESSION_PAID_REQUEST_BUDGET`
set to a small non-zero number and a billable provider, and asserts that the total number of
provider calls across all games is `<= SESSION_PAID_REQUEST_BUDGET`. That test fails today
(`T1b`: 5 creates → 5 calls with a limit of 1).

---

### SEC-002 - HIGH - A visitor credential is transmitted to a provider it was not issued for

**Files / locations**

- `worker/src/game/handler.ts` - `handleCreate()` lines 139-193: the credential's `provider` field
  is never compared with the game's provider. The check exists only in `handleMove()` at lines
  399-410.
- `worker/src/game/handler.ts` - `playOpeningMove()` line 270: `toResolvedCredential(payload.credential)`
  is handed to the adapter without any provider validation.
- `worker/src/providers/credentials.ts` - `resolveCredential()` lines 41-66. It reads
  `context.credential.apiKey` and `context.credential.accountId` and **never looks at
  `context.credential.provider`** - the `ResolvedCredential` type
  (`packages/contracts/src/decision.ts` lines 65-70) does not even carry the provider.
- `worker/src/providers/openai.ts` line 147 / `worker/src/providers/clef.ts` line 163 - the
  credential becomes `Authorization: Bearer <key>` on that provider's endpoint.

**Reproduction procedure**

Scratch test `T2` (real `createProviderRegistry`, stubbed upstream that records the outbound
request):

```ts
await handleGameSessionRequest(
  context,
  internal('/internal/create', {
    requestId: 'r1',
    gameId: 'g_cred_00001',
    provider: 'openai',
    humanColor: 'black',
    credential: { provider: 'jev', apiKey: 'VISITOR-TYPESAFE-KEY-0001' },
  }),
);
```

Output:

```
T2 evidence: outbound url = https://api.openai.com/v1/decisions
T2 evidence: outbound Authorization = Bearer VISITOR-TYPESAFE-KEY-0001
```

For contrast, the _move_ path rejects exactly the same mismatch:

```
T2b evidence: move with mismatched credential -> 400 {"error":{"code":"bad-request",
  "message":"The credential is for a different provider than this game."}}
```

**Expected behaviour**

The contract's `visitorCredentialSchema` carries a `provider` field
(`packages/contracts/src/decision.ts` line 56) precisely so the server can route the key to the
vendor that issued it. A credential declared for one provider must never be sent to another
provider's endpoint. The move path already enforces this; the create path must too.

**Actual behaviour**

`POST /api/game` with `provider: "openai"` and a credential declared for `jev` sends the
TypeSafe key to `api.openai.com` as a bearer token. The key is disclosed to a third party that
was never issued it, where it will be logged by that vendor. The same applies to a Cloudflare
token (`clef`) sent to TypeSafe or OpenAI, and to a `clef` credential's `accountId`, which is
interpolated into the Cloudflare account-scoped URL
(`worker/src/providers/clef.ts` `buildClefUrl`, line 86).

**Supporting evidence**

The `T2` output above is the outbound HTTP request captured at the `fetch` boundary of the real
adapter. `worker/src/providers/credentials.ts` line 46 shows the provider field is never read.

**Recommended remediation**

Add the same check the move path has, at the top of `handleCreate`:

```ts
if (
  payload.credential !== undefined &&
  payload.credential.provider !== payload.provider
) {
  throw new GameError(
    'bad-request',
    'The credential is for a different provider than this game.',
  );
}
```

Better: carry the provider in `ResolvedCredential` and have `resolveCredential()` assert
`credential.provider === provider` itself, so no adapter can be called with a foreign key even if
a future caller forgets the check.

**Verification test**

A test that creates a game with `provider: 'openai'` and a credential declared for `'jev'`,
asserting a `400 bad-request` and asserting that **no outbound request was made**
(`telemetry.providerCalls === 0`). The same test for `clef`/`openai`/`jev` in every combination.

---

### SEC-003 - HIGH - A revoked session token plus its idempotency key is exchanged for a live token (session hijack)

**Files / locations**

- `worker/src/game/idempotency.ts` - `decideIdempotency()` lines 52-72, and the comment at
  lines 44-50 that claims: _"a key is not a bearer token: only the session that made the original
  request may replay it, so a captured key cannot be used to harvest a live session token."_
- `worker/src/game/handler.ts` - `handleMove()` lines 383-393 (the idempotency check runs
  **before** `checkGameAccess` at line 395), and `reissueWithCurrentToken()` lines 1004-1026.
  `reissueWithCurrentToken` mints a fresh token bound to `current.sessionId` - the **current**
  session - and returns it to whoever presented the request.
- `worker/src/security/session-token.ts` - `sign()` lines 148-156. The payload is
  `base64url(JSON.stringify(claims))`: **plaintext, not encrypted**. Anyone holding a token can
  read its `sessionId`.
- `worker/src/game/state.ts` - `IdempotencyRecord.sessionId` line 90 and the comment at lines
  88-90: _"A replay must present the same session, so a key cannot be used to harvest a live
  token."_

**Reproduction procedure**

End to end against the real Worker (scratch test `H4`):

1. `POST /api/game {"provider":"mock","humanColor":"white"}` → token **T0** (session **S0**).
2. `POST /api/move` with `T0`, idempotency key **K**, move `e2e4` → 200; the response carries
   token **T1** (session **S1**). **T0 is now revoked.**
3. `GET /api/game?...&sessionToken=T0` → **401** - the rotation works for reads.
4. `POST /api/move` with **T0**, key **K**, move `e2e4` → **200**, and the response carries a
   token bound to **S1**, the _current_ session.
5. `POST /api/move` with that token and a fresh key → **200**: the caller who presented the
   revoked token is now playing the game.

```
H4 evidence: first move -> 200
H4 evidence: GET state with the revoked token -> 401 {"error":{"code":"unauthorized",
  "message":"This session may not act on this game."}}
H4 evidence: replay with the revoked token -> 200
H4 evidence: the hijacking move -> 200 {"contractVersion":1,"gameId":"g_5fcc9c345d3d","branchId":"main",
  "sessionToken":"v1.k1.eyJ..."}
```

Handler-level scratch test `T3` shows the same and prints the readable payload:

```
T3 evidence: token payload is readable base64url JSON: eyJnYW1lSWQiOiJnX3JlcGxheV8wMDAxIiwi...
T3 evidence: session id inside the token = 666f1bae-f97d-42bd-b4db-794d4af3b767
T3 evidence: session id after the move = 361df5dd-354a-4e15-a02c-5672352906ce
T3 evidence: replay of the revoked request -> 200
T3 evidence: session id in the replayed response = 361df5dd-354a-4e15-a02c-5672352906ce
T3 evidence: hijack move -> 200
T3 evidence: line after the hijack = [{"from":"e2","to":"e4"},{"from":"b8","to":"c6"},
  {"from":"d2","to":"d4"},{"from":"a8","to":"b8"}]
```

**Expected behaviour**

Either of the two, consistently:

- the session-token rotation is a revocation, so a superseded token must never be able to obtain
  a _current_ token; or
- the replay is a convenience for a client that lost a response, in which case it must be
  restricted so that it cannot be used by anyone who is not that client.

The code asserts both at once and delivers neither: `worker/src/game/idempotency.ts` lines 44-50
and `worker/src/game/state.ts` lines 88-90 both claim the replay "cannot be used to harvest a live
session token". It can.

**Actual behaviour**

The session identifier is _inside_ the token, in plaintext. Presenting a revoked token therefore
satisfies `record.sessionId === presentedSessionId`, the idempotency check short-circuits
**before** the authorisation check, and `reissueWithCurrentToken` hands back a token for the
current session. The precondition is knowing the idempotency key and the move of a prior request
in that session; the key is client-chosen (any string of 8-128 characters,
`packages/contracts/src/api.ts` line 84) and is sent in the request body.

The behaviour is _deliberate_ - `tests/security/session-token.test.ts` line 122 asserts it
("is answered from the record when it replays the move it superseded") - but the security
consequence was not carried with it, and the code comments state the opposite.

**Supporting evidence**

The `H4`/`T3` output above. The `sessionIdOf` in `T3` shows the replayed token carries the
_current_ session id (`361df5dd...`), not the presented one (`666f1bae...`).

**Recommended remediation**

Do not re-issue a _current_ session token from the replay path. Options:

1. Re-issue the replayed response with a token bound to the **presented** session id (the one the
   idempotency record already carries), not to `current.sessionId`. The replay then hands back
   exactly what the original request handed back, and the rotation keeps its meaning.
2. Or: keep the current behaviour but rotate the session id on _every_ replay as well, so a
   replayed token is a one-shot capability and a captured token cannot be re-used to obtain a
   second live token.
3. Or: bind the idempotency record to a server-held nonce that is not derivable from the token
   (e.g. an HMAC of the key with a _separate_ secret), so that possession of the token does not
   imply possession of the replay capability.

Whichever is chosen, delete or correct the two comments that assert the property does not hold,
and correct the ADR/contract wording in `packages/contracts/src/api.ts` lines 25-38, which
currently promises _"re-issues the response with a current token"_.

**Verification test**

```ts
// The replay must not upgrade a revoked token into a live one.
const replay = await submitMove(staleToken, { from: 'e2', to: 'e4' }, sameKey);
expect(status).toBe(200);
const claims = sessionIdOf(replay.sessionToken);
expect(claims).not.toBe(sessionIdOf(currentToken)); // fails today
// and the replayed token must not authorise a new move:
expect(
  await submitMove(replay.sessionToken, { from: 'd2', to: 'd4' }, newKey).status,
).toBeGreaterThanOrEqual(400);
```

---

### SEC-004 - MEDIUM - The move handler returns HTTP 200 for a commit that was silently dropped, and the branch is then permanently wedged

**Files / locations**

- `worker/src/game/handler.ts` - `handleMove()`, the commit at lines 617-661. The
  compare-and-swap at lines 624-631 detects that the session moved on while the provider call
  was in flight and returns `{ next: undefined, result: undefined }` - i.e. it discards the
  commit. **The result of that update is never inspected**, and line 677 returns
  `return jsonBody(body)` with the full success body regardless.
- `worker/src/game/handler.ts` - `handleBranch()`, the commit at lines 905-924. It checks only
  `recordIsOurs` (lines 909-914); there is **no** session compare-and-swap, unlike the move path.
- `worker/src/game/handler.ts` - `handleBranch()` lines 750-768: the branch handler never sets
  `pendingTurn` on the branch it forks from, so it does not exclude a concurrent move on that
  branch (the move handler _does_ check `pendingTurn`, line 441).
- `worker/src/game/handler.ts` - `releaseReservation()` lines 1136-1164: it clears `pendingTurn`
  and deletes the idempotency record, but is only called on the _provider-failure_ path
  (line 574), never when a commit is dropped.

**Reproduction procedure**

Scratch test `T7`: start a move, hold the provider call open, advance the session identifier
directly in the store (which is exactly what "another request advanced the session while this one
was waiting on the provider" means, per the comment at lines 625-628), then release the provider.

```
T7 evidence: HTTP status = 200
T7 evidence: response claims ply = 2  modelMove = {"id":"b8c6","san":"Nc6","from":"b8","to":"c6"}
T7 evidence: response history = [{"id":"e2e4",...},{"id":"b8c6",...}]
T7 evidence: stored line = []
T7 evidence: stored lastDecisionId = null
T7 evidence: stored pendingTurn = {"idempotencyKey":"main:idem-drop-00001","fingerprint":"main|e2e4",...}
T7 evidence: stored idempotency record = {"status":"in-flight",...,"response":null,...}
T7 evidence: the next move on the same branch -> 409 {"error":{"code":"conflict",
  "message":"Another move is already being applied to this branch."}}
```

**Expected behaviour**

If the commit cannot land, the request must fail (e.g. `409 conflict`), the reservation must be
released, and the client must not be told a move was played. The client is the authority on what
happened; a success body that describes a move the authoritative state does not contain is worse
than an error.

**Actual behaviour**

The client receives `200` with `ply: 2`, a `modelMove` and a two-move `history`. The stored
state has **no moves at all**. `pendingTurn` and the idempotency record are left `in-flight`
forever, so every subsequent move on that branch is refused with `409 conflict` and the same
idempotency key is refused with `409 conflict` - the game is permanently unplayable, with no
error ever shown to the player.

**Reachability note (honest assessment).** In the current design a single game can hold only one
live branch token (the session identifier is per game and rotates on every state change), so a
concurrent _move_ on a second branch is not reachable. The reachable route is a **branch request
and a move request racing on the same branch**: `handleBranch` does not set `pendingTurn`
(lines 750-768), so it does not exclude a move that is already reserved, and its commit
(lines 905-924) has no session compare-and-swap, so it can rotate the session identifier while a
move is waiting on the provider. The window is narrow - it is the single `await tokens.mint(...)`
between the branch's reservation transaction and its commit transaction - but the input gate of
a Durable Object is open across that await, and a Durable Object's commit is a second storage
round trip. The consequence when it is hit is total (see above), and the handler has no
`it.fails` test asserting the failure, so a regression here would be silent.

**Supporting evidence**

The `T7` output above, plus the code paths cited.

**Recommended remediation**

1. Inspect the result of the commit update and fail the request when the commit did not land:
   return `409 conflict` ("the game state changed while the model was thinking") and call
   `releaseReservation()` so the branch is not left wedged.
2. Add the same session compare-and-swap to the branch commit (`current.sessionId !==
reservation.sessionId`) that the move commit has, and have the branch handler record the
   session id it reserved against.
3. Have `handleBranch` reserve the source branch (set `pendingTurn`) for the duration of the
   fork, so a branch and a move on the same branch cannot interleave.
4. Add a `PendingTurn` expiry: a `pendingTurn` older than `PROVIDER_TIMEOUT_MS * 2` should be
   treated as abandoned and cleared, so a wedged branch can recover.

**Verification test**

The `T7` test as written, asserting `status >= 400` on the interrupted move, that the stored
line is empty, and that a subsequent move on the same branch succeeds.

---

### SEC-005 - MEDIUM - The paid-request budget is per game, is never refunded, and is consumed by failed calls

**Files / locations**

- `worker/src/game/state.ts` line 110 and `worker/src/game/handler.ts` line 171 - the budget is a
  field of `GameState`, i.e. per Durable Object, i.e. per game.
- `worker/src/game/handler.ts` - `reserveBudget()` is called at line 228 (opening move) and line
  484 (human move), i.e. **before** the provider call (correct), and the reserved amount is
  written into the state in the same transaction.
- `worker/src/game/handler.ts` - `releaseReservation()` lines 1136-1164: it restores the
  idempotency record and `pendingTurn` but **not** `budget`.
- `worker/src/security/budget.ts` - `evaluateBudget()` lines 39-53; `BUDGET_WINDOW_MS` is one
  hour, `DEFAULT_SESSION_PAID_REQUEST_BUDGET` is 60.

**Reproduction procedure**

Scratch test `T4` (real registry, upstream returns HTTP 500, budget limit 1):

```
T4 evidence: move with a failing provider -> 503 {"error":{"code":"provider-unavailable",...}}
T4 evidence: budget after the failure = {"used":1,"windowStartedAt":1792622907774}
T4 evidence: the next move -> 429 {"error":{"code":"rate-limited",
  "message":"This session has used its request budget. Try again later."}}
```

Scratch test `T8` (opening move fails):

```
T8 evidence: create status = 503 {"error":{"code":"provider-unavailable",...}}
T8 evidence: the game exists anyway = g_open_fail_01
T8 evidence: budget = {"used":1,"windowStartedAt":1792623280933}
T8 evidence: moves = []
```

**Expected behaviour**

A budget that exists to bound spend should bound spend. Budget units consumed by a call that
never produced a decision should either be refunded or charged knowingly; and the budget should
bound the deployment's exposure, not one game's.

**Actual behaviour**

A single upstream 5xx consumes a budget unit that is never refunded, and the next legitimate move
is refused with `429 rate-limited` for the rest of the hour. A visitor who plays during a
provider outage is locked out of their own game. Combined with SEC-001, the budget bounds nothing
across games: `SESSION_PAID_REQUEST_BUDGET` is documented as _"Maximum billable provider requests
allowed per session per hour"_ (`docs/deployment/ENVIRONMENT.md` line 39) but the "session" is
one game, and games are free to create.

There is also a double-spend path: if the provider call times out (8 s default) _after_ the
upstream has accepted and billed the request, `releaseReservation` frees the idempotency key and
the client's retry starts a second paid call. The contract cannot prevent this without an
upstream idempotency key, but nothing in the code acknowledges it.

**Supporting evidence**

The `T4` and `T8` output above.

**Recommended remediation**

1. Refund the reserved budget unit in `releaseReservation()` when the provider call failed
   _before_ the upstream could have been billed, or at minimum make the refund explicit and
   documented.
2. Move the budget out of `GameState` into a visitor-scoped store (see SEC-001) so that it
   bounds the deployment, not one game.
3. Document the at-least-once behaviour on provider timeout, or send an idempotency key to the
   provider if the upstream supports one.

**Verification test**

A test that makes the provider fail and then asserts that the session's remaining budget is
unchanged, and that the next move is not refused with `rate-limited`.

---

### SEC-006 - MEDIUM - `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` is documented as a deployment control and implemented nowhere

**Files / locations**

- `worker/src/env.ts` line 35 - declared in the `WorkerEnv` contract.
- `docs/deployment/ENVIRONMENT.md` line 40 - _"Maximum concurrent outbound provider calls across
  the whole deployment."_ Default `4`.
- `.env.example` line 43 - same.
- `worker/src/providers/http.ts` - `postJson()` lines 188-243: no concurrency accounting.
- `worker/src/game/handler.ts` - `performModelTurn()` lines 1069-1100: no concurrency accounting.

**Reproduction procedure**

```
$ cd ~/jev_gambit
$ rg -n "GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS" --glob '!node_modules' .
worker/src/env.ts:35:  GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS?: string;
.env.example:43:GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS="4"
docs/deployment/ENVIRONMENT.md:40:| `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` | No | `4` | Maximum concurrent outbound provider calls across the whole deployment. |
```

There is no reader. (`ARENA_MAX_PLY` and `ARENA_MAX_PROVIDER_CALLS`, `worker/src/env.ts` lines
42-43, are in the same state; they are presumably for a future arena feature and are less
serious.)

**Expected behaviour**

A documented control is either implemented or removed from the documentation. The CI gate
`scripts/check-env-parity.ts` only checks that the variable is _declared_ in all three places
(lines 123-154), never that it is _used_, so a control that does nothing passes every gate.

**Actual behaviour**

There is no bound on the number of concurrent outbound provider calls. With SEC-001, an anonymous
client can hold arbitrarily many outbound calls open at once; each one also occupies a Durable
Object. The deployment documentation tells an operator that a limit of 4 is in force when it is
not.

**Supporting evidence**

The `rg` output above.

**Recommended remediation**

Implement the limit - a module-level counter in the provider layer, or a Durable Object acting as
a semaphore - or delete the variable from `worker/src/env.ts`, `.env.example` and
`docs/deployment/ENVIRONMENT.md`. Extend `scripts/check-env-parity.ts` to fail when a variable is
declared but never read, so the two cannot drift again.

**Verification test**

A test that issues more concurrent billable requests than the limit and asserts that the number
of simultaneous outbound calls never exceeds `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS`.

---

### SEC-007 - MEDIUM - The branch handler neither reserves the branch nor compare-and-swaps its commit

**Files / locations**

- `worker/src/game/handler.ts` - `handleBranch()`, lines 683-938.
  - The reservation transaction (lines 705-863) checks `branch.pendingTurn !== null` (line 757)
    but **never sets** `pendingTurn` on the branch it forks from.
  - The commit (lines 905-924) checks only `recordIsOurs` (lines 909-914). The move commit, by
    contrast, additionally checks `current.sessionId !== reservation.sessionId` (line 628).
- `worker/src/game/handler.ts` - `handleMove()` line 441 checks `branch.pendingTurn !== null`.

**Reproduction procedure**

Two concurrent `POST /api/branch` requests with different idempotency keys on the same branch,
against the real handler:

```
T5 evidence: branch A -> 200  branch B -> 401
```

The observed outcome depends on interleaving: in the run above the second request lost the race
and was refused with `401 unauthorized` (a confusing status for "somebody else branched first"),
because the first branch's commit had already rotated the session identifier before the second
request reached its reservation transaction. In the other interleaving - the second request's
reservation landing between the first's reservation and its commit - **both requests succeed**,
two branches are created, and both commits rotate the session identifier, so the first response's
token is dead on arrival.

The same missing reservation is what makes the branch/move race in SEC-004 reachable.

**Expected behaviour**

Two concurrent branch requests for the same branch should produce one branch and one clear
failure (e.g. `409 conflict`), and the losing request should not receive a token that is already
revoked. The move handler's compare-and-swap pattern should be applied symmetrically.

**Actual behaviour**

The branch handler relies on the session rotation for mutual exclusion instead of an explicit
compare-and-swap, so the outcome is timing-dependent and the error the loser sees (`401
unauthorized`) does not describe what happened.

**Supporting evidence**

The `T5` output above, plus the code paths cited. The loss of the first token in the
"both succeed" interleaving was not observed directly because the natural interleaving in the
in-memory store produced the `401` variant.

**Recommended remediation**

1. Add the session compare-and-swap to the branch commit, mirroring `handleMove()` lines 624-631.
2. Set `pendingTurn` on the source branch for the duration of the fork, so a branch and a move
   cannot interleave on the same branch (see SEC-004).
3. Return `409 conflict` rather than `401 unauthorized` when the branch loses a race.

**Verification test**

Two concurrent branch requests with different keys: assert that exactly one branch exists, that
the loser's status is `409`, and that the winner's token is still valid.

---

### SEC-008 - MEDIUM - The session token is transported in a URL query string

**Files / locations**

- `apps/web/src/api/client.ts` - `gameState()` lines 127-144: the token is placed in the query
  string of `GET /api/game`.
- `packages/contracts/src/api.ts` - `gameStateQuerySchema` lines 105-112: the token is a query
  parameter by contract.
- `worker/src/routes/game.ts` - `gameStateRoute()` lines 45-63.
- `worker/src/app.ts` line 75 - the application log records `path: url.pathname` only, so the
  application's own log is clean. The exposure is in everything _around_ the application.

**Reproduction procedure**

```
H7 evidence: the request URL is
  https://jevs-gambit.test/api/game?gameId=g_bf0148d4db7d&branchId=main&sessionToken=<TOKEN>
H7 evidence: status = 200
```

**Expected behaviour**

A bearer capability should travel in a header or a body, never in a URL.

**Actual behaviour**

The session token - the only credential the game has - appears in the request URL. It is therefore
recorded in the browser's history and address bar, in any HTTP proxy's access log, in
Cloudflare's own edge logs (which are enabled: `worker/wrangler.jsonc` `"observability": {"enabled": true}`),
and in any `Referer` header the page might emit (mitigated here by `referrer-policy: no-referrer`,
but only for the _page's_ referrer, not for the request URL itself). A token in a log is a token
that outlives the session it protects.

**Supporting evidence**

The `H7` output above, and `apps/web/src/api/client.ts` lines 132-137.

**Recommended remediation**

Move `GET /api/game` to `POST /api/game/state` with the token in the body, or send it in an
`Authorization: Bearer` header. If the query form must be kept for compatibility, at minimum
document that the deployment's edge logs must be configured not to record query strings, and set
`Cache-Control: no-store` on the response (already done).

**Verification test**

A test asserting that no request the browser client issues carries the token in a URL - e.g. a
`fetchImpl` spy over `ApiClient.gameState()` that asserts the token is not in `input`.

---

### SEC-009 - LOW - No size limit on the provider response body

**Files / locations**

- `worker/src/providers/http.ts` - `postJson()` lines 217-239: `await response.text()` reads the
  whole upstream body into memory with no bound, then `JSON.parse` it.

**Reproduction procedure**

Point the adapter at an upstream that returns a multi-megabyte body; the Worker allocates it all.

**Expected behaviour**

An outbound response should be bounded, the way the inbound request body is
(`MAX_REQUEST_BYTES`, `packages/contracts/src/api.ts` line 42).

**Actual behaviour**

There is no bound. A compromised or malfunctioning upstream can exhaust the Worker's 128 MB
memory limit.

**Supporting evidence**

`worker/src/providers/http.ts` lines 217-239 - `text()` is called with no length check.

**Recommended remediation**

Read the body with a cap (e.g. `response.body.getReader()` accumulating to 1 MB) and fail closed
with `malformed-response` beyond it.

**Verification test**

A test with a stub upstream returning a 2 MB body, asserting the adapter raises
`malformed-response` and does not OOM.

---

### SEC-010 - LOW - The post-deployment smoke test tolerates a 404 from `/api/health`, so the release gate does not prove the API works

**Files / locations**

- `scripts/smoke-test.sh` lines 147-155: a 404 from `SMOKE_API_PATH` (default `/api/health`) is
  reported as _"no route there yet - expected"_ and does not fail the gate. The comment says
  _"When /api/health exists, tighten this to require 2xx."_ - `/api/health` **does** exist
  (`worker/src/routes/health.ts`, `worker/src/routes/router.ts` line 17), and the tightening was
  never done.
- `.github/workflows/release.yml` lines 366-373 and 474-481 - the smoke test is the only
  post-deployment check that the API answers.

**Reproduction procedure**

```
$ curl -s -o /dev/null -w '%{http_code}\n' https://<host>/api/health
404
$ bash scripts/smoke-test.sh https://<host>
  api:  HTTP 404 at /api/health (no route there yet - expected)
SMOKE OK: https://<host> is healthy.
```

**Expected behaviour**

A release that deploys a Worker whose API routes are missing should fail the gate.

**Actual behaviour**

It passes with `SMOKE OK`.

**Supporting evidence**

The script excerpt and the router entry.

**Recommended remediation**

Require a 2xx from `/api/health` now that the route exists; keep the 404 tolerance behind an
explicit opt-in environment variable if it is still wanted for some intermediate state.

**Verification test**

A test that runs the smoke-test script against a stub origin returning 404 on `/api/health` and
asserts a non-zero exit code.

---

### SEC-011 - LOW - `pnpm exec vitest run` with no `--project` filter runs the billable and the 30-minute suites

**Files / locations**

- `vitest.config.ts` lines 22-30 - `projects` includes `./vitest.live.config.ts` and
  `./vitest.perft.config.ts`.
- `vitest.live.config.ts` - reads `.env` and injects the real `TYPESAFE_API_KEY`
  (lines 67-74) and runs real billable calls.
- `package.json` - `test:unit`, `test:integration`, `test:security` all pass `--project`;
  `test` passes three `--project` flags; but the bare `vitest run` does not.

**Reproduction procedure**

```
$ cd ~/jev_gambit && pnpm exec vitest run
# runs unit, integration, security, live (real provider calls) and perft (~30 min)
```

**Expected behaviour**

A bare `vitest run` should not spend money or take half an hour.

**Actual behaviour**

It does both. The live suite is bounded by a hard call cap of 6 (`tests/live/jev.live.test.ts`),
so the monetary exposure is small, but the behaviour is surprising and the perft project makes
the default run impractical.

**Supporting evidence**

The config files above.

**Recommended remediation**

Move the `live` and `perft` projects out of the root `projects` array into standalone configs
that must be named explicitly, or make the root config exclude them by default.

**Verification test**

A CI assertion that `vitest list` without `--project` contains no file under `tests/live/` or
`packages/chess-core/tests/perft*`.

---

### SEC-012 - LOW - A failed opening provider call orphans a Durable Object and spends budget the client never learns about

**Files / locations**

- `worker/src/game/handler.ts` - `handleCreate()` lines 139-193: the game state is written
  (lines 147-175) **before** `playOpeningMove()` is called (line 179).
- `worker/src/game/handler.ts` - `playOpeningMove()` lines 202-309: the budget is reserved
  (line 228) and written (line 235); if the provider call fails (line 265) the error propagates
  out of `handleCreate` and the response is an error. There is no `releaseReservation()` call on
  this path and no deletion of the game.

**Reproduction procedure**

Scratch test `T8` (upstream returns HTTP 500):

```
T8 evidence: create status = 503 {"error":{"code":"provider-unavailable",...}}
T8 evidence: the game exists anyway = g_open_fail_01
T8 evidence: budget = {"used":1,"windowStartedAt":1792623280933}
T8 evidence: moves = []
T8 evidence: pendingTurn = null
```

**Expected behaviour**

A create that fails should leave no game, or at least no consumed budget and no bill.

**Actual behaviour**

The Durable Object exists, one budget unit is consumed, and the client - which received only an
error - never learns the `gameId`, so the game is unreachable and can never be played or cleaned
up. Repeating the request creates another object and another budget unit.

**Supporting evidence**

The `T8` output above.

**Recommended remediation**

On a failure in `playOpeningMove`, either delete the game state, or refund the budget and leave
the game in a state the client can recover (for example by returning the `gameId` and the token
in the error response so the client can retry the opening move).

**Verification test**

A test that makes the opening provider call fail and then asserts that the store contains no
state for that `gameId` (or that the budget is `used: 0`).

---

## Checks that passed - findings that are _not_ defects

These were exercised and are correct. The orchestrator should read this as coverage, not as
praise.

**1. The server really does own the rules (ADR-001).**
`chess.js` is invoked only through `packages/chess-core`; the worker never re-implements a rule.
`ChessGameImpl.move()` (`packages/chess-core/src/game.ts` lines 128-164) selects the move from
the _server's own_ legal list, so a client cannot reach a move by naming squares.
`buildGame()` (`worker/src/game/engine.ts` line 28) always rebuilds the position from the stored
line, so repetition-sensitive state is recomputed per branch.

**2. The client cannot submit a legal-move list, a position, a provider or an upstream URL.**
Every request schema is `.strict()`.
`H2 evidence: move with a client legalMoves field -> 400`
`H2 evidence: create with an endpoint field -> 400`
`H2 evidence: move with a provider field -> 400`
`tests/security/state-tampering.test.ts` and `tests/security/request-validation.test.ts` cover
this as well. There is no generic proxy: the upstream URLs are module constants
(`JEV_ENDPOINT`, `OPENAI_ENDPOINT`, `CLEF_API_BASE`) and the model names come from a build-time
allowlist (`worker/src/providers/models.ts`).

**3. The model can only return a candidate identifier, and the server applies the looked-up move
(ADR-003).**
`resolveSelectedCandidate()` (`worker/src/game/decision.ts` lines 37-50) looks the id up in a
`Map` built from the server's own candidate set and throws
`invalid-provider-selection` if it is absent. `performModelTurn()` then applies the move with
`options.plan.game.moveById(turn.selected.id)` (`worker/src/game/handler.ts` line 1091) - the
looked-up move, never one reconstructed from the provider's answer. There is no fallback move and
no random substitution; the existing test at
`worker/src/game/__tests__/handler.test.ts` line 235 asserts the line is left untouched when the
provider names an impossible move. The adapters double-check independently
(`selectCandidate()` in `worker/src/providers/choice.ts` lines 101-110; the OpenAI adapter's own
check at `worker/src/providers/openai.ts` lines 200-203).

**4. The client cannot influence the outbound provider body.**
`T6 evidence: outbound body = {"model":"jev-latest","state":{"game":"chess","turn":"white",
"board":[...],"fen":"rnbqkbnr/...","lastMoves":[],"moveNumber":1},"questions":{"move":{...,"criteria":
{"a2a3":"a3 - pawn from a2 to a3","a2a4":...}}}}`
The body is built exclusively from the server's `DecisionState` and the server's candidate set
(`worker/src/providers/state.ts`). The only client influence is _which_ legal move was played, and
that move is validated server-side first.

**5. Forged session tokens are refused and are never acted upon.**
`H3 evidence: forged token -> 401`; `tests/security/session-token.test.ts` covers altered
signatures, altered payloads, unknown `kid`, and garbage, and asserts that the game does not
move. The HMAC is SHA-256 over `v1.<kid>.<payload>`, the key must be at least 32 characters
(`worker/src/security/session-token.ts` lines 106-113), and the keyring supports one previous key
for rotation (ADR-004). `assertTokenScope()` (`worker/src/routes/context.ts` lines 152-156)
binds a token to one game _and_ one branch.

**6. Credentials never reach the browser bundle, an error body, or a log line.**
The built bundle (`apps/web/dist/assets/*.js`, 1.5 MB) contains no credential-shaped string and
no reference to `TYPESAFE_API_KEY`, `OPENAI_API_KEY`, `CLOUDFLARE_API_TOKEN` or
`STATE_SIGNING_KEY`; the only build-time variable the client reads is `VITE_API_BASE_URL`.
`H6 evidence: status = 403 ... telemetry = ["{\"event\":\"provider_call\",...,\"errorKind\"
:\"authentication\"}", ...]` - the visitor's key appears in neither the body nor the telemetry.
Both loggers take a _closed_ set of scalar fields
(`worker/src/services/log.ts` lines 16-34, `worker/src/providers/log.ts` lines 19-30), so there is
no field that could carry a secret. The provider HTTP layer never puts a response body into an
error message (`worker/src/providers/http.ts` lines 127-152), and Cloudflare's `message` strings
are deliberately not copied (`worker/src/providers/clef.ts` lines 104-122). Unexpected exceptions
are logged by _name_ only (`describeError()`, `worker/src/game/errors.ts` lines 83-88).

**7. Request limits and origin checks work.**
`H5 evidence: oversized body -> 413`; `MAX_REQUEST_BYTES` is 16 KiB; the content type must be
JSON; the `Origin` header is checked against the request's own origin
(`worker/src/security/request.ts` lines 88-98, `worker/src/app.ts` lines 132-144) - a cross-origin
`Origin` is refused with 403. The security headers are strict and complete
(`worker/src/security/headers.ts`): `default-src 'none'`, `script-src 'self'` with no
`unsafe-inline`/`unsafe-eval`, `connect-src 'self'`, `form-action 'none'`,
`frame-ancestors 'none'`, plus HSTS, `no-referrer` and `nosniff`.

**8. Game termination is enforced and no provider call is spent on it.**
`worker/src/game/handler.ts` lines 455-460 refuse a move in a finished game with `409 game-over`
_before_ the budget is reserved and before the provider is called; lines 477-479 detect that the
human's own move ended the game and skip the provider call entirely (the contract allows
`modelMove`/`decision` to be null for exactly this case).
`tests/security/game-termination.test.ts` and `tests/integration/terminal-position.test.ts` pin
this down, the latter asserting `providerCalls === 0` on the mating move.

**9. Idempotency really does prevent a second provider call for one move.**
`tests/security/idempotency.test.ts` fires two identical requests concurrently and asserts
exactly one `provider_call` telemetry line, and that both responses agree. The mechanism is
sound: the reservation is exclusive, and the `pendingTurn` on the branch survives the provider
call so a second request finds the branch busy and is refused with `409 conflict` instead of
starting a second call (`worker/src/game/handler.ts` lines 441-452). The budget is reserved
_before_ the provider call (lines 481-488), so a refused request spends nothing.

**10. Deployment hygiene is good.** The CI workflow reads no secrets, pins every action to a
commit SHA, grants only `contents: read`, uses `persist-credentials: false`, and runs Trivy plus
the repository's own `scripts/check-no-secrets.sh`. The release workflow builds an immutable,
content-addressed artifact, verifies its manifest before deploying, deploys to staging first and
smoke-tests it, and requires a `production` environment with reviewer approval. `wrangler.jsonc`
keeps the provider credentials out of `vars` (only `STATE_SIGNING_KEY_ID` is there). `.env` is
git-ignored and untracked (`git ls-files | grep env` lists only `.env.example`).
`pnpm exec eslint .` and `pnpm exec tsc -p worker/tsconfig.json --noEmit` are both clean, and
the 33 Playwright end-to-end tests pass.

---

## Unverified areas

These could not be checked with the evidence available, and no finding is claimed for them.

1. **Live provider behaviour.** No `TYPESAFE_API_KEY` was used. The TypeSafe, Cloudflare and
   OpenAI adapters were exercised only against contract fixtures and a stub `fetch`; the wire
   formats were not re-verified against the live APIs. The live suite was deliberately not run
   (it is billable and outside every gate).
2. **The real Durable Object's transaction and input-gate semantics.** The reachability argument
   in SEC-004 and the interleaving argument in SEC-007 are derived from the documented
   `storage.transaction()` and input-gate behaviour, and were reproduced against
   `MemoryGameStore`, not against a live Durable Object under real concurrency. The _consequences_
   are certain (the `T7` output); only the exact interleaving that triggers them is uncertain.
   A concurrency test against the real runtime should be written before the fix is considered
   verified.
3. **Cloudflare platform-level protections.** Whether the account has WAF rules, rate limiting or
   a `ratelimits` binding configured outside this repository is unknown; `worker/wrangler.jsonc`
   declares none. SEC-001's severity assumes no platform-level control.
4. **The deployment environment.** `docs/deployment/README.md` describes settings that must be
   applied in the Cloudflare dashboard (environment protection rules, trusted-key configuration).
   Those were not verified - the dashboard is not reachable from here.
5. **Frontend runtime behaviour under adversarial input.** The end-to-end suite passes, but the
   browser client was not fuzzed with hostile provider responses, oversized histories or
   pathological positions. The client validates every response against the contract schemas
   (`apps/web/src/api/client.ts` lines 196-203), which is a strong mitigation, but it was not
   tested against a hostile server.
6. **`apps/web` accessibility and rendering.** Out of the stated review dimensions; the
   Playwright suite covers the basics (keyboard play, live-region announcements, promotion
   selector, capture animation, stalemate detection).
7. **The `mock` provider in production.** `mock` is advertised by `/api/providers` with
   `configured: true` and `billable: false`, so a visitor may choose to play against the
   deterministic mock even on a deployment that has real credentials. That costs nothing and
   breaks no invariant, but it is a product decision that should be made explicitly rather than
   by omission.

---

## What must be fixed before Phase 1 can be accepted

1. **SEC-001** - bind the paid-request quota to something a caller cannot mint, and stop the
   unauthenticated `POST /api/game` from reaching a billable provider. This is the one finding
   that lets a stranger spend the deployment's money.
2. **SEC-002** - reject a credential whose `provider` does not match the game's provider in the
   create path, exactly as the move path already does.
3. **SEC-003** - stop the replay path from re-issuing a _current_ session token, and correct the
   three comments and the contract wording that assert the opposite.
4. **SEC-004** - do not answer `200` for a commit that was dropped; release the reservation so
   the branch is not permanently wedged.
5. **SEC-005** - refund the budget when a provider call fails, and move the budget out of the
   per-game state.
6. **SEC-006** - implement `GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS` or delete it from the contract
   and the documentation.

SEC-007 through SEC-012 should be scheduled but do not by themselves block acceptance, provided
the orchestrator records them as accepted risks with owners.
