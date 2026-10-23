/**
 * Intercepting the application's telemetry.
 *
 * The application writes one telemetry line per request, per decision and per
 * branch, with `console.info` (`worker/src/services/log.ts` and
 * `worker/src/providers/log.ts`). During a measurement that line would be
 * written to the *test runner's* output, which costs far more than the
 * application does and would swamp the number being measured.
 *
 * The benchmark therefore replaces `console.info` for the duration of the
 * measurement and counts the lines instead of printing them. Nothing is
 * printed through it while the replacement is in place, so the replacement
 * is exactly the thing the repository's `no-console` rule is about.
 */

/* eslint-disable no-console -- the benchmark replaces `console.info` for the
   duration of a measurement so that the application's telemetry line is
   counted rather than printed. The rule exists to keep stray output out of
   the application's logs; the benchmark emits none through this path, and
   the disable is confined to the helper below. */

/** Runs a workload with the application's telemetry counted, not printed. */
export async function countTelemetry<T>(
  run: () => Promise<T>,
): Promise<{ readonly result: T; readonly lines: number }> {
  const original = console.info;
  let lines = 0;
  console.info = (): void => {
    lines += 1;
  };
  try {
    const result = await run();
    return { result, lines };
  } finally {
    console.info = original;
  }
}

/* eslint-enable no-console */
