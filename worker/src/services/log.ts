/**
 * Secret-safe application telemetry.
 *
 * One JSON object per line, written with `console.info`. The set of fields is
 * closed: there is no field that could carry a credential, a session token, an
 * `Authorization` header or a provider response body, so there is no code
 * path by which one could leak.
 *
 * The provider layer has its own logger with the same discipline; this one
 * covers the request, decision and branch layers.
 */

/** The kinds of event the application records. */
export type LogEvent =
  'request' | 'game_created' | 'decision' | 'branch_created' | 'game_resigned' | 'error';

/** The complete, closed set of fields a log line may contain. */
export interface LogFields {
  readonly event: LogEvent;
  readonly requestId?: string | undefined;
  readonly method?: string | undefined;
  readonly path?: string | undefined;
  readonly status?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly latencyMs?: number | undefined;
  readonly selectedId?: string | undefined;
  readonly inputTokens?: number | undefined;
  readonly gameId?: string | undefined;
  readonly branchId?: string | undefined;
  readonly outcome?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly detail?: string | undefined;
}

/**
 * Writes one structured log line.
 *
 * Only the fields declared above are ever emitted. Nothing is interpolated
 * from a request body, a credential or a provider response.
 */
export function logEvent(fields: LogFields): void {
  const payload: Record<string, string | number> = { event: fields.event };

  if (fields.requestId !== undefined) payload.requestId = fields.requestId;
  if (fields.method !== undefined) payload.method = fields.method;
  if (fields.path !== undefined) payload.path = fields.path;
  if (fields.status !== undefined) payload.status = fields.status;
  if (fields.durationMs !== undefined) payload.durationMs = fields.durationMs;
  if (fields.provider !== undefined) payload.provider = fields.provider;
  if (fields.model !== undefined) payload.model = fields.model;
  if (fields.latencyMs !== undefined) payload.latencyMs = fields.latencyMs;
  if (fields.selectedId !== undefined) payload.selectedId = fields.selectedId;
  if (fields.inputTokens !== undefined) payload.inputTokens = fields.inputTokens;
  if (fields.gameId !== undefined) payload.gameId = fields.gameId;
  if (fields.branchId !== undefined) payload.branchId = fields.branchId;
  if (fields.outcome !== undefined) payload.outcome = fields.outcome;
  if (fields.errorCode !== undefined) payload.errorCode = fields.errorCode;
  if (fields.detail !== undefined) payload.detail = fields.detail;

  console.info(JSON.stringify(payload));
}
