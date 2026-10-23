/**
 * The request boundary.
 *
 * Everything that arrives from the network is untrusted, so the limits are
 * enforced before any application logic sees the body: the size, the content
 * type, the JSON syntax and the shape. These tests pin the *behaviour* of
 * each refusal — the reason code and the fact that nothing was parsed.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { assertAllowedOrigin, parseBody, readJsonBody, RequestRejected } from '../request.js';

/** A request with a JSON body of the given text. */
function jsonRequest(body: string, headers: Record<string, string> = {}): Request {
  return new Request('https://api.example/api/game', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
}

/** A request whose body is the given bytes. */
function byteRequest(bytes: Uint8Array, headers: Record<string, string> = {}): Request {
  return new Request('https://api.example/api/game', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: bytes.buffer as ArrayBuffer,
  });
}

describe('readJsonBody', () => {
  it('reads a well-formed JSON body', async () => {
    const body = await readJsonBody(jsonRequest('{"gameId":"g-1"}'));

    expect(body).toEqual({ gameId: 'g-1' });
  });

  it('refuses a body that declares itself too large', async () => {
    const request = jsonRequest('{}', { 'content-length': '999999' });

    await expect(readJsonBody(request)).rejects.toMatchObject({
      name: 'RequestRejected',
      reason: 'payload-too-large',
    });
  });

  it('refuses a body that is too large even when the declared length lies', async () => {
    const request = jsonRequest(JSON.stringify({ pad: 'x'.repeat(200) }), {
      'content-length': '1',
    });

    await expect(readJsonBody(request, 100)).rejects.toMatchObject({
      reason: 'payload-too-large',
    });
  });

  it('ignores a content length that is not a number', async () => {
    const request = jsonRequest('{"a":1}', { 'content-length': 'not a number' });

    await expect(readJsonBody(request)).resolves.toEqual({ a: 1 });
  });

  it('refuses a body that is not JSON', async () => {
    const request = jsonRequest('not json at all');

    await expect(readJsonBody(request)).rejects.toMatchObject({
      name: 'RequestRejected',
      reason: 'malformed-json',
    });
  });

  it('refuses a body whose content type is not JSON', async () => {
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{"a":1}',
    });

    await expect(readJsonBody(request)).rejects.toMatchObject({
      reason: 'unsupported-media-type',
    });
  });

  it('accepts a content type that names JSON with a charset', async () => {
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: '{"a":1}',
    });

    await expect(readJsonBody(request)).resolves.toEqual({ a: 1 });
  });

  it('accepts a request whose content type says nothing about JSON', async () => {
    // A body sent as bytes carries no content type of its own.
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      body: new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x31, 0x7d]),
    });

    await expect(readJsonBody(request)).resolves.toEqual({ a: 1 });
  });

  it('reads a body of zero bytes as invalid JSON rather than as nothing', async () => {
    await expect(readJsonBody(jsonRequest(''))).rejects.toMatchObject({
      reason: 'malformed-json',
    });
  });

  it('reads a body of bytes that are not valid UTF-8 without crashing', async () => {
    // The bytes are not valid UTF-8; the decoder replaces them, and the
    // result is refused as malformed JSON rather than as a crash.
    const bytes = new Uint8Array([0xff, 0xfe, 0xfd]);

    await expect(readJsonBody(byteRequest(bytes))).rejects.toMatchObject({
      reason: 'malformed-json',
    });
  });

  it('names the reason it refused', async () => {
    const error = await readJsonBody(jsonRequest('not json')).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RequestRejected);
    expect((error as RequestRejected).reason).toBe('malformed-json');
    expect((error as RequestRejected).message).toBe('request body is not valid JSON');
  });
});

describe('parseBody', () => {
  const schema = z.object({ gameId: z.string().min(1) }).strict();

  it('returns the parsed body when it matches', () => {
    expect(parseBody(schema, { gameId: 'g-1' })).toEqual({ gameId: 'g-1' });
  });

  it('refuses a body that does not match', () => {
    expect(() => parseBody(schema, { gameId: '' })).toThrow(RequestRejected);
  });

  it('refuses a body with an unknown field', () => {
    expect(() => parseBody(schema, { gameId: 'g-1', extra: true })).toThrow(RequestRejected);
  });

  it('reports the invalid-shape reason', () => {
    try {
      parseBody(schema, { gameId: 42 });
      expect.unreachable('parseBody should have refused the body');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(RequestRejected);
      expect((error as RequestRejected).reason).toBe('invalid-shape');
    }
  });
});

describe('assertAllowedOrigin', () => {
  it('accepts a request with no origin header', () => {
    const request = new Request('https://api.example/api/game', { method: 'POST' });

    expect(() => assertAllowedOrigin(request, ['https://app.example'])).not.toThrow();
  });

  it('accepts an origin that is allowed', () => {
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      headers: { origin: 'https://app.example' },
    });

    expect(() => assertAllowedOrigin(request, ['https://app.example'])).not.toThrow();
  });

  it('refuses an origin that is not allowed', () => {
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });

    expect(() => assertAllowedOrigin(request, ['https://app.example'])).toThrow(RequestRejected);
  });

  it('refuses every origin when none is allowed', () => {
    const request = new Request('https://api.example/api/game', {
      method: 'POST',
      headers: { origin: 'https://app.example' },
    });

    expect(() => assertAllowedOrigin(request, [])).toThrow(RequestRejected);
  });
});
