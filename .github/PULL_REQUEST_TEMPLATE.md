<!--
  Pull request template for Jev's Gambit.

  Please fill this in. The checklist at the bottom is not decoration: the
  repository is a public game server that talks to paid model providers, and a
  credential that reaches a pull request is a credential that has to be
  rotated.
-->

## What changed

<!-- One or two sentences. What is different after this pull request? -->

## Why

<!--
The problem this pull request solves. Link the issue it closes
("Closes #123") if there is one.
-->

## How it was tested

<!--
Be specific — a reviewer needs to be able to repeat what you did.

Check the boxes that apply, and add the commands you ran:

- [ ] `pnpm test:unit`
- [ ] `pnpm test:integration`
- [ ] `pnpm test:security`
- [ ] `pnpm test:coverage`
- [ ] `pnpm test:e2e`
- [ ] `pnpm typecheck`
- [ ] `pnpm lint`
- [ ] `pnpm format:check`
- [ ] Manual testing (describe what you did and what you expected):
-->

## Checklist

<!--
Tick every box. Leave a box unticked and explain why in a comment; do not
delete it.
-->

- [ ] I have read the repository's `README.md` and `PLAN.md` and my change
      does not contradict them.
- [ ] My change does not weaken the core invariant: **Jev can only ever
      return the identifier of a legal move.** Any provider result is
      re-validated against the server's authoritative legal set before it is
      applied.
- [ ] **No secrets, API keys or provider credentials are included anywhere in
      this pull request** — not in the diff, not in a comment, not in a
      screenshot, not in a test fixture, and not in a log line or an error
      message.
- [ ] **No provider credential is reachable from the browser bundle.** New
      code that runs in `apps/web/` imports nothing from `worker/src/` and
      reads no secret.
- [ ] I did not commit `apps/web/dist/`, `coverage/`, `test-results/` or any
      other build output.
- [ ] New behaviour is covered by a test, and the existing suites still pass.
- [ ] `pnpm format:check` and `pnpm lint` pass locally.
- [ ] If this pull request needs a configuration or secret change in a
      deployment environment, I have said so **here**, by name, and without
      writing the value itself.

## Screenshots or recordings

<!--
Optional. For visual changes, before/after is ideal. Redact anything that
looks like a key, a token or a session identifier.
-->
