/**
 * Request validation at the trust boundary.
 *
 * Everything that arrives from the network is untrusted. This module enforces
 * the limits - size, content type, JSON shape - before any application logic
 * sees the data, so a malformed or hostile request cannot reach the rules
 * engine or a provider.
 */

import type { z } from 'zod';

import { MAX_REQUEST_BYTES } from '@jevs-gambit/contracts';

/** Why a request was rejected before reaching application logic. */
export type RequestRejection =
  'payload-too-large' | 'unsupported-media-type' | 'malformed-json' | 'invalid-shape';

export class RequestRejected extends Error {
  readonly reason: RequestRejection;

  constructor(reason: RequestRejection, message: string) {
    super(message);
    this.name = 'RequestRejected';
    this.reason = reason;
  }
}

/**
 * Read and parse a JSON request body, enforcing the size limit.
 *
 * The size is checked against the declared `Content-Length` first - cheap and
 * rejects most oversized requests before a single byte is read - and then
 * against the actual bytes received, because `Content-Length` is a claim made
 * by the client and cannot be trusted on its own.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_REQUEST_BYTES,
): Promise<unknown> {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (Number.isFinite(length) && length > maxBytes) {
      throw new RequestRejected('payload-too-large', 'request body is too large');
    }
  }

  const contentType = request.headers.get('content-type');
  if (contentType !== null && !contentType.toLowerCase().includes('application/json')) {
    throw new RequestRejected('unsupported-media-type', 'request body must be application/json');
  }

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new RequestRejected('payload-too-large', 'request body is too large');
  }

  let text: string;
  try {
    text = new TextDecoder().decode(buffer);
  } catch {
    throw new RequestRejected('malformed-json', 'request body is not valid UTF-8');
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RequestRejected('malformed-json', 'request body is not valid JSON');
  }
}

/**
 * Validate a body against a schema.
 *
 * The schema is `.strict()`, so unknown fields are rejected rather than
 * ignored - an unexpected field is usually a sign of a confused or hostile
 * client, and silently dropping it hides the problem.
 */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new RequestRejected('invalid-shape', 'request body failed validation');
  }
  return result.data;
}

/** Reject a request whose `Origin` is not permitted. */
export function assertAllowedOrigin(request: Request, allowedOrigins: readonly string[]): void {
  const origin = request.headers.get('origin');
  if (origin === null) {
    // A same-origin form post or a non-browser client omits Origin. Requests
    // that carry credentials are protected by the session token, not by Origin.
    return;
  }
  if (!allowedOrigins.includes(origin)) {
    throw new RequestRejected('invalid-shape', 'request origin is not allowed');
  }
}
