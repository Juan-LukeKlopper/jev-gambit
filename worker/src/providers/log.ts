/**
 * Secret-safe provider telemetry.
 *
 * The provider layer is the only part of the worker that ever touches a
 * credential, so it also owns the rule that no secret can reach a log line.
 *
 * This module therefore does not accept a free-form object: it accepts a
 * closed set of scalar fields, and it serialises exactly those fields. There
 * is no code path from an API key, an `Authorization` header or a request
 * body into the output, because there is no field that could carry one.
 *
 * The permitted fields are: provider id, model, request id, latency, HTTP
 * status, token counts, the selected candidate id and the error kind.
 */

import type { ProviderErrorKind, ProviderId } from '@jevs-gambit/contracts';

/** The complete, closed set of fields a provider log line may contain. */
export interface ProviderLogFields {
  readonly provider: ProviderId;
  readonly outcome: 'success' | 'error';
  readonly model?: string;
  readonly requestId?: string;
  readonly latencyMs?: number;
  readonly status?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly selectedId?: string;
  readonly errorKind?: ProviderErrorKind;
}

/**
 * Writes one structured provider log line.
 *
 * Only the fields declared above are ever emitted. Nothing is interpolated
 * from the request or the response body.
 */
export function logProviderEvent(fields: ProviderLogFields): void {
  const payload: Record<string, string | number> = {
    event: 'provider_call',
    provider: fields.provider,
    outcome: fields.outcome,
  };

  if (fields.model !== undefined) {
    payload.model = fields.model;
  }
  if (fields.requestId !== undefined) {
    payload.requestId = fields.requestId;
  }
  if (fields.latencyMs !== undefined) {
    payload.latencyMs = fields.latencyMs;
  }
  if (fields.status !== undefined) {
    payload.status = fields.status;
  }
  if (fields.inputTokens !== undefined) {
    payload.inputTokens = fields.inputTokens;
  }
  if (fields.outputTokens !== undefined) {
    payload.outputTokens = fields.outputTokens;
  }
  if (fields.selectedId !== undefined) {
    payload.selectedId = fields.selectedId;
  }
  if (fields.errorKind !== undefined) {
    payload.errorKind = fields.errorKind;
  }

  console.info(JSON.stringify(payload));
}
