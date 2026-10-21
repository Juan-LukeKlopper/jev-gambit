/**
 * Counting the provider calls the Worker makes — without touching production
 * code.
 *
 * The provider layer emits exactly one structured telemetry line per
 * outbound decision (`event: "provider_call"`), and writes it to
 * `console.info`. A test can therefore count the decisions the Worker made by
 * watching that one function: no seam is added to the Worker, and nothing
 * about its behaviour changes while the test runs.
 *
 * Two numbers are reported, because they answer different questions:
 *
 *  - `providerCalls` — how many telemetry lines were written;
 *  - `providerRequestIds` — how many *distinct* request identifiers the
 *    calls were made under. A duplicated request makes one decision, so the
 *    second number is the one that answers "how many decisions were taken".
 */

import { vi } from 'vitest';

/** What the Worker wrote while a block ran. */
export interface ProviderTelemetry {
  /** Every telemetry line the Worker wrote while the block ran. */
  readonly lines: readonly string[];
  /** The number of provider-call telemetry lines. */
  readonly providerCalls: number;
  /** The distinct request identifiers the provider calls were made under. */
  readonly providerRequestIds: readonly string[];
  /**
   * The number of provider calls that reached the network.
   *
   * A provider that refuses locally — because it holds no credential, for
   * instance — still writes a telemetry line, but it carries no HTTP status,
   * because nothing was sent. This count is the number of lines that do.
   */
  readonly providerOutboundCalls: number;
}

/** Whether a value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Parse a telemetry line as JSON, if it is JSON. */
function parseJson(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether a telemetry line describes a provider call. */
function isProviderCall(line: string): boolean {
  const parsed = parseJson(line);
  return isRecord(parsed) && parsed.event === 'provider_call';
}

/** Summarise the telemetry lines. */
function summarise(lines: readonly string[]): ProviderTelemetry {
  const providerLines = lines.filter((line) => isProviderCall(line));
  const requestIds = new Set<string>();
  let outboundCalls = 0;
  for (const line of providerLines) {
    const parsed = parseJson(line);
    if (!isRecord(parsed)) {
      continue;
    }
    if (typeof parsed.requestId === 'string') {
      requestIds.add(parsed.requestId);
    }
    if (typeof parsed.status === 'number') {
      outboundCalls += 1;
    }
  }
  return {
    lines,
    providerCalls: providerLines.length,
    providerRequestIds: [...requestIds],
    providerOutboundCalls: outboundCalls,
  };
}

/**
 * Run a block and report the provider calls it caused.
 *
 * The console spy is always removed, even when the block throws.
 */
export async function withProviderTelemetry<T>(
  block: () => Promise<T>,
): Promise<{ readonly value: T; readonly telemetry: ProviderTelemetry }> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
    lines.push(
      args
        .map((argument) => (typeof argument === 'string' ? argument : String(argument)))
        .join(' '),
    );
  });
  try {
    const value = await block();
    return { value, telemetry: summarise(lines) };
  } finally {
    spy.mockRestore();
  }
}
