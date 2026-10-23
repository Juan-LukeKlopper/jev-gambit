/**
 * Test-only fault injection for the turn lifecycle (CON-P2-003).
 *
 * This module has **no production surface**: there is no environment variable,
 * no HTTP endpoint and no configuration that arms a fault. Tests arm faults
 * by importing `armFault` directly. In production `maybeFault` is a no-op
 * unless a test in the same process has armed it, which never happens outside
 * the test runner.
 *
 * Faults are process-global and intentionally simple: one function per named
 * boundary point. `disarmAll` clears every armed fault and should be called
 * in `afterEach`.
 */

/** The fault-injection boundaries of the turn lifecycle. */
export type FaultPoint =
  | 'before-reservation'
  | 'after-reservation'
  | 'before-dispatch'
  | 'during-dispatch'
  | 'after-response-before-commit'
  | 'after-commit-before-response'
  | 'during-guard-release'
  | 'during-recovery-and-client-retry'
  /**
   * The branch path, after the branch has been created and before its
   * response has been committed.
   *
   * A branch costs no provider call, so its window between "the branch
   * exists" and "the response is stored" is the whole of its in-flight
   * period — and it is the period a duplicate request has to wait through.
   */
  | 'after-branch-reservation';

type FaultFn = (point: FaultPoint) => unknown;

const armed = new Map<FaultPoint, FaultFn>();

/** Arms a fault at `point`. Replaces any previously armed fault there. */
export function armFault(point: FaultPoint, fn: FaultFn): void {
  armed.set(point, fn);
}

/** Clears every armed fault. */
export function disarmAll(): void {
  armed.clear();
}

/** Returns true when a fault is armed at `point`. */
export function isFaultArmed(point: FaultPoint): boolean {
  return armed.has(point);
}

/**
 * Invokes the fault armed at `point`, if any.
 *
 * Returns whatever the fault returns (including a promise), so callers may
 * `await` it. A thrown fault propagates to the caller. When no fault is
 * armed this is a no-op.
 */
export function maybeFault(point: FaultPoint): unknown {
  const fn = armed.get(point);
  if (fn === undefined) {
    return undefined;
  }
  return fn(point);
}
