/**
 * The application: routing, the origin check and the response headers.
 */

import { describe, expect, it } from 'vitest';
import { errorResponseSchema, providersResponseSchema } from '@jevs-gambit/contracts';

import { createApp } from '../../app.js';
import { testEnv } from '../../game/__tests__/helpers.js';

function app() {
  return createApp(testEnv());
}

describe('the application', () => {
  it('answers the health check', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/health'),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ ok: true });
  });

  it('describes the providers', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/providers'),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
    const parsed = providersResponseSchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
  });

  it('answers 404 for an unknown path', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/nope'),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(404);
    const parsed = errorResponseSchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
  });

  it('answers 405 for the wrong method', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/move', { method: 'GET' }),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(405);
    const parsed = errorResponseSchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
  });

  it('answers 405 for a write to a read-only endpoint', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/providers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(405);
  });

  it('refuses a request from an origin that is not allowed', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/health', {
        headers: { origin: 'https://evil.example' },
      }),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(403);
  });

  it('accepts a same-origin request', async () => {
    const response = await app().fetch(
      new Request('https://app.example/api/health', {
        headers: { origin: 'https://app.example' },
      }),
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
  });

  it('puts the security headers on every response, including errors', async () => {
    const ok = await app().fetch(
      new Request('https://app.example/api/health'),
      {} as ExecutionContext,
    );
    expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');

    const missing = await app().fetch(
      new Request('https://app.example/api/nope'),
      {} as ExecutionContext,
    );
    expect(missing.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(missing.headers.get('x-frame-options')).toBe('DENY');
  });
});
