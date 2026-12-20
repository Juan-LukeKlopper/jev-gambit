# P2-SEC-005 fix - the cookieless-visitor denial of service

## The defect

The first implementation of the create-game limiter charged every request
without a `__jg_visitor` cookie to one shared bucket, literally named
`'anonymous'`:

```ts
const visitorId = readVisitorId(request) ?? 'anonymous';
```

The cookie was minted on the _response_, so the first request from every
browser was decided against that shared bucket while every later request got
its own. Because the games in that bucket are never finished, they stay
_active_ for the whole `CREATE_GAME_ACTIVE_TTL_HOURS` (24 hours by default),
and the shared bucket's per-visitor active cap (8 by default) was reached
after eight clients.

A shared bucket is a shared **resource**. Eight games created by one client
locked out every other cookieless client of the deployment for 24 hours, and
because a refusal does not mint a cookie, the lockout could not be escaped:
every later request was `'anonymous'` again. The abuse control was itself a
denial-of-service vector aimed at the deployment's own users - and, in
particular, at the privacy-conscious visitor whose browser blocks cookies and
who therefore shared one bucket with every other cookieless visitor on the
internet.

The end-to-end suite showed it as a cliff: ten tests passed, then every
remaining test failed with

```
- paragraph: Too many game creation requests. Please try again later.
```

and the worker's log showed `create-game-limited: per-visitor-active-cap` for
every one of them.

The reasoning in the earlier evidence file - "cookieless requests fall into
one shared anonymous bucket, so dropping the cookie does not grant unlimited
access" - was wrong in the way that matters: the shared bucket does not grant
the _dropper_ unlimited access, it grants the dropper the ability to deny
access to everybody else.

## The identity model now

A visitor is a server-set cookie (`__jg_visitor`, random UUID, `HttpOnly`,
`SameSite=Lax`, `Secure`, `Path=/`), never a client-supplied address header,
which is spoofable. A request that arrives **without** the cookie is given
**its own** identity for that one admission decision:

- the request is charged to a bucket nobody else shares, and
- the same id is handed back in the `Set-Cookie` header, so a client that
  accepts cookies is a stable visitor from its next request onwards.

There is no shared bucket. The string `'anonymous'` no longer appears in the
admission path.

The price is stated plainly rather than hidden: **a client that discards
cookies can evade the per-visitor caps.** What still bounds it is the

- the **global rate cap** (`CREATE_GAME_RATE_LIMIT_GLOBAL`, 300 per 10 min by
  default),
- the **global active cap** (`CREATE_GAME_ACTIVE_CAP_GLOBAL`, 10 000), and
- the platform `ratelimits` binding.

The per-visitor caps remain in force for the normal case - a client that
accepts the cookie.

### The platform binding

`CREATE_GAME_RATE_LIMIT` is still consulted first and is still keyed on the
visitor id, never on a client-supplied address header. Because a cookieless
request now has its own id, the platform counter is a _per-visitor_ backstop
rather than an aggregate one for those requests; the aggregate bound for them
is the Durable Object's global rate cap, which is the stricter of the two
(300 per 600 s against 1000 per 60 s) and is charged whichever identity the
request carries.

### What did not change

- The limiter is still a Durable Object with shared state, not a
  process-local map.
- The limiter is still **fail-open**: a missing binding or an unreachable
  Durable Object allows the request. The billable inference guard remains
  **fail-closed**.
- The global rate cap and the global active cap are unchanged and were not
  relaxed for any environment.
- The admission decision order is unchanged: per-visitor rate, global rate,
  per-visitor active, global active.

## The TTL sweep now has an alarm

An abandoned game holds its active slot until its TTL expires. The admission
decision always swept expired games, but a deployment that went quiet would
have kept every abandoned game in storage for ever, because no admission
would arrive to sweep it. The Durable Object now also runs the sweep on an
**alarm**, scheduled for the earliest expiry in its state, and re-arms itself
for the next one.

## Tests

- `worker/src/security/__tests__/create-game-limiter.test.ts` - the decision
  function and the Durable Object: no shared bucket, the per-visitor caps, the
  global caps, the sweeps, the alarm, the release path.
- `tests/security/create-game-anonymous.test.ts` - **rewritten**. It now
  asserts that one cookieless visitor's traffic cannot exhaust another
  cookieless visitor's quota (the regression test for this defect), and that
  cookieless traffic is still bounded by the _global_ cap.
- `tests/security/create-game-active-cap.test.ts` - **rewritten**. It now
  presents a consistent `__jg_visitor` cookie, so it genuinely exercises the
  per-visitor active cap (a cookieless request is its own visitor and can no
  longer trip that cap). It also asserts that a _failed_ creation gives its
  slot back.
- `tests/security/create-game-limiter-alarm.test.ts` - **new**. It drives the
  real Durable Object in the real runtime: the alarm is armed when a game is
  admitted, and running it sweeps an abandoned game and re-arms the sweep.
- `tests/security/create-game-burst.test.ts`, `create-game-cookie.test.ts` and
  `create-game-evasion.test.ts` - unchanged; none of them depended on the
  shared bucket.

## The end-to-end suite

Against a freshly started origin, with the deployment's real default limits
and no test-only configuration of any kind: **33 passed, 0 failed**.

## A note on the limits for the suite

The suite is _not_ run against raised limits. The fix is in the identity
model, not in the numbers: the global caps that the suite now exercises are
the same numbers the deployment ships with.
