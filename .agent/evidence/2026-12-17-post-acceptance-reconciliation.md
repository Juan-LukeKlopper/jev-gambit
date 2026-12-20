# 2026-12-17 - post-acceptance ledger, packet, docs and env reconciliation

**Recorded by:** ledger/docs reconciliation subagent
**Date:** 2026-12-17
**Tree:** HEAD `6fae6fd2899fd382a6f782c0fc51346ec6209374` (working tree also carries
concurrent remediation edits by other agents)
**Authority for the review facts below:** the orchestrator review at `6fae6fd`
(2026-12-17, clean tree) as recorded in the session log, plus
`.agent/reviews/PHASE-2-INDEPENDENT-REVIEW.md`,
`.agent/reviews/PHASE-2-REVIEW-PACKET.md`, `artifacts/bench/BASELINE.md`, and
`artifacts/e2e-chromium.log`.

## Why this file exists

The Phase 2 packet and the project ledgers/docs disagreed with the reviewed
tree and with each other. This pass corrects the record without re-running
the test suites or claiming runs it did not perform.

## Corrections applied

- `.agent/STATE.md`: replaced the stale Phase 2A-in-progress ledger with Phase
  2 ACCEPTED / Phase 3 PLANNED, added the concise 2026-12-17 update
  (review verified numbers, findings, remediation status, open items), and
  refreshed the live-provider, gate-source and immediate-next-actions
  sections.
- `.agent/TASKS.json`: phase 2 state `ACCEPTED`; every Phase 2 task marked
  `ACCEPTED` with notes/evidence pointing at existing `.agent/evidence/`
  files, the review packet, the independent review, or
  `artifacts/bench/BASELINE.md`; `P2-REM-006` pointed at
  `.agent/evidence/P2-SEC-005-identity-fix.md` (the referenced
  `P2-REM-006.md` does not exist); `P2-REVIEW-300` completed/accepted. Phase 3
  remains `PLANNED` with no tasks. JSON validated.
- `.agent/reviews/LATEST-REVIEW-PACKET.md` and
  `.agent/reviews/PHASE-2-REVIEW-PACKET.md`: kept byte-identical; removed the
  early duplicate §7/§8 block; filled §6 from `artifacts/bench/BASELINE.md`
  with dirty-tree/single-run/mock-provider/Miniflare caveats; filled §7/§8
  consistently with the independent review and `ed1473d` remediation; marked
  SEC-007 and SEC-009 FIXED with evidence; corrected the E2E result (historic
  matrix log 20 failed / 4 skipped / 328 passed in 1.9h; chromium at
  `6fae6fd` 86 passed / 1 failed / 1 skipped; full matrix rerun pending);
  corrected stale "downgraded/test missing" wording in §2b; removed all
  unfilled placeholders; added the dated post-acceptance remediation note and
  recorded that the independent review covered `b29e6f0` before remediation
  `ed1473d` and Phase 2C `4344c80`.
- `README.md`: Phase 2 complete; feature list (provider selection, BYOK,
  alternate timelines, PGN export, resign/restart, persistence, accessibility,
  mock demo, live Jev Phase 1 only, Clef/OpenAI fixture-only); precise test
  counts (1,177 unit / 35 integration / 64 security / 97 oracle = 1,373;
  coverage gate 1,276 at 93.46%/93.7%; Playwright 88 × 6 projects with honest
  pending-matrix status); quick start works on fresh clone with dev-only
  signing-key fallback; BYOK vs operator `.env` instructions; deployment docs
  link and no-public-deployment statement; removed "timelines UI is Phase 2".
- `jev_gambit_compendium.md`: regenerated status, current-state, authority,
  recorded-disagreements, blocked, not-to-do, reading-routes and
  stale/superseded sections for 2026-12-17 with sources; inventory JSON **not**
  regenerated because the working tree was dirty with concurrent remediation
  edits (noted in the compendium).
- `docs/deployment/README.md`, `docs/deployment/ENVIRONMENT.md`:
  rate-limit `namespace_id` `"1001"`; `VITE_API_BASE_URL` naming; removed
  unused `ARENA_MAX_PLY` and `ARENA_MAX_PROVIDER_CALLS`; corrected BYOK
  concurrency description to independent caps (P2R-001); added/refreshed
  BYOK-only deployment note; made `STATE_SIGNING_KEY` requirement explicit in
  one-time/by-hand quick steps and secrets table.
- `.env.example`: removed `ARENA_*`; renamed `API_BASE_URL` to
  `VITE_API_BASE_URL`; corrected BYOK concurrency comment.
- `worker/src/env.ts`: removed the unused `ARENA_MAX_PLY` and
  `ARENA_MAX_PROVIDER_CALLS` fields.

## Verification run by this pass

| Command                                                                                                  | Outcome                                                                                                          |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `node scripts/check-env-parity.ts`                                                                       | exit 0 - 23 Worker contract variables, 24 `.env.example` variables, 28 documented variables, 4 platform bindings |
| `node -e "JSON.parse(require('fs').readFileSync('.agent/TASKS.json','utf8'))"`                           | valid JSON                                                                                                       |
| `pnpm exec prettier --check` on the changed markdown/JSON/TS files (`.env.example` excluded - no parser) | exit 0 - all matched files use Prettier style                                                                    |
| `pnpm --filter @jevs-gambit/worker typecheck`                                                            | exit 0                                                                                                           |
| `pnpm typecheck` (root, all packages)                                                                    | exit 0                                                                                                           |
| `cmp .agent/reviews/LATEST-REVIEW-PACKET.md .agent/reviews/PHASE-2-REVIEW-PACKET.md`                     | identical                                                                                                        |
| `git rev-list --count HEAD` / `git ls-files` / `git ls-files '*.ts' '*.tsx'`                             | 15 / 385 / 245 (read for the compendium state table)                                                             |

**Not run by this pass:** unit/integration/security/oracle/coverage/E2E test
suites, build, benchmark, inventory regeneration. The test/coverage/E2E numbers
quoted in the ledger, packet and compendium are the orchestrator review facts
at `6fae6fd` (2026-12-17) or earlier artifact runs, cited as such.

## Left for the orchestrator

1. Review/verify the concurrent remediation edits
   (`scripts/e2e-server.sh`, `scripts/dev.sh`, `.github/workflows/ci.yml`,
   `tests/e2e/accessibility.spec.ts`) before committing; then rerun the full
   Playwright matrix (6 projects × 88 tests) and record the result. The
   historic full-matrix log is not green.
2. Re-run deterministic gates on the final combined tree after all agents
   land; commit the reconciliation. If desired, regenerate
   `jev_gambit_compendium-inventory.json` from a clean tree.
3. Operator/deploy steps remain: no deployment, `wrangler` unauthenticated,
   release workflow untested, `Oracle` required check admin step, live Jev
   only Phase 1 verified, Clef/OpenAI fixture-only, SEC-005 and cookie-less
   per-visitor cap evasion accepted/documented.
