# Rolling back a release

A rollback is a redeployment of a Worker version that is already known to
work. Cloudflare keeps every version, so this takes seconds and does not
require a rebuild.

## Decide what to roll back

| Symptom                                         | Roll back?             | Notes                                                                                                                               |
| ----------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| The page is broken, or the API returns 5xx      | **Yes**                | The usual case.                                                                                                                     |
| A provider is misbehaving                       | Maybe                  | Rolling back does not change a provider credential. Rotate the secret instead ([ENVIRONMENT.md](ENVIRONMENT.md#rotating-a-secret)). |
| The game logic plays illegal moves              | **Yes, immediately**   | That is the invariant the whole project exists to protect.                                                                          |
| A release went out with the wrong secrets       | **No**                 | Fix the secret and redeploy. Rolling back restores the old code but keeps the new secrets.                                          |
| A Durable Object migration broke the deployment | **No**                 | Migrations cannot be undone. See [Durable Objects](#durable-objects-cannot-be-rolled-back).                                         |
| Only staging is broken                          | Roll back staging only | The two environments are different Workers; production is untouched.                                                                |

## Roll back by hand

Run these from the repository root.

**1. Find the version to roll back to.**

```sh
pnpm --filter @jevs-gambit/worker exec wrangler versions list
```

```
┌──────────────────┬────────────┬──────────────────────────────┬──────────┐
│ id               │ created    │ source                      │ active   │
├──────────────────┼────────────┼──────────────────────────────┼──────────┤
│ 8f2c...            │ 2026-10-... │ Uploaded                     │ 100%     │
│ 41ab...            │ 2026-10-... │ Uploaded                     │          │
└──────────────────┴────────────┴──────────────────────────────┴──────────┘
```

The `id` is the Worker **version** id. `wrangler deployments` shows the same
information from the deployment side, including which version is live.

**2. Check what that version is.**

```sh
pnpm --filter @jevs-gambit/worker exec wrangler versions view <version-id>
```

**3. Roll back.**

```sh
pnpm --filter @jevs-gambit/worker exec wrangler rollback <version-id> \
  --message "rollback: <what broke>"
```

Add `--name jevs-gambit-staging` if you are rolling back staging rather
than production.

**4. Verify.**

```sh
bash scripts/smoke-test.sh https://<worker-name>.<subdomain>.workers.dev
```

The smoke test is the same check the release workflow runs. If it passes,
the rollback is good; if it fails, the problem is not in the code version
you rolled back to.

## Roll back from the release workflow

The release workflow only ever deploys the tag that triggered it, so there
is no "deploy an old branch" escape hatch - by design. To roll back through
the workflow:

1. Create a patch tag for the last known-good commit:

   ```sh
   git tag -a v0.1.3 -m 'Rollback to the v0.1.2 build'
   git push origin v0.1.3
   ```

   The tag must point at a commit that was already released and verified.
   Do not tag a new commit for a rollback; re-deploy the old code.

2. The workflow builds that tag, deploys it to staging, smoke-tests staging,
   and waits for the `production` approval exactly as a normal release
   does.

3. If the rollback itself has to happen faster than a full workflow run -
   production is down right now - do the `wrangler rollback` by hand instead
   and let the tag catch up afterwards. A rollback that takes a build cycle
   is not a rollback.

## What a rollback does **not** undo

- **Durable Object state.** The authoritative game state lives in the
  Durable Object, not in the Worker version. Rolling the code back does not
  roll the data back. A game in progress carries on with the old code and
  the state that the new code wrote.
- **Secrets.** A secret set with `wrangler secret put` is independent of
  the deployed code. Rolling back keeps whatever the secrets are now.
- **Sessions.** If `STATE_SIGNING_KEY` was rotated as part of the bad
  release, the tokens that the new key signed are not verifiable by the old
  code. Affected players have to start a new game. If the key was _not_
  rotated, sessions survive the rollback untouched.
- **Routes and domains.** Those belong to the Worker, not to a version, and
  are unaffected.
- **Other Workers.** Staging and production are separate Workers. Rolling
  back production does not roll back staging.

## Durable Objects cannot be rolled back

The `migrations` array in `worker/wrangler.jsonc` is append-only. A
migration that has been applied to the account cannot be un-applied, and
editing the array makes the Worker un-deployable. If a migration is what
broke the release:

1. Roll the code back to a version deployed **before** the migration, if
   one exists. The Durable Object namespace and its data stay as they are;
   the old code simply does not use the new binding.
2. If no such version exists, the fix is forward, not backward: write a
   Worker that works with the migrated namespace, deploy it, and migrate
   forward with a new tag.

Never edit an applied migration tag. Add a new one.

## After a rollback

1. Run the smoke test and record the result.
2. Write down what broke and when it was noticed. A rollback without a note
   becomes the same bug twice.
3. If the rollback was done by hand, cut a patch tag so that the repository
   and the running Worker agree on what is deployed.
4. If a secret was involved, rotate it - a bad release is often a leaked
   secret, and rolling back the code does not un-leak the credential.
5. Fix forward, on a branch, and let the normal release pipeline ship it.
