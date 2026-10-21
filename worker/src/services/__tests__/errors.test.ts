/**
 * The mapping from a provider failure to a contract error code.
 *
 * A provider failure is never leaked: the client gets a code and a message
 * from a fixed table, and the provider's own text stays on the server.
 */

import { describe, expect, it } from 'vitest';
import { ProviderError, type ProviderErrorKind } from '@jevs-gambit/contracts';

import { providerErrorCode, SAFE_MESSAGES, errorResponseFor } from '../errors.js';
import { GameError } from '../../game/errors.js';

describe('providerErrorCode', () => {
  it('maps every kind onto a contract code', () => {
    const expected: Readonly<Record<ProviderErrorKind, string>> = {
      authentication: 'forbidden',
      'rate-limited': 'rate-limited',
      timeout: 'provider-timeout',
      unavailable: 'provider-unavailable',
      'malformed-response': 'provider-error',
      'invalid-selection': 'invalid-provider-selection',
      'not-configured': 'provider-not-configured',
      unknown: 'provider-error',
    };
    for (const [kind, code] of Object.entries(expected)) {
      expect(providerErrorCode(kind as ProviderErrorKind)).toBe(code);
    }
  });
});

describe('errorResponseFor', () => {
  it('never repeats the provider message', async () => {
    const error = new ProviderError(
      'authentication',
      'jev',
      'provider rejected the credential Bearer sk-secret-value',
    );
    const response = errorResponseFor(error, 'req-0001');
    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).not.toContain('sk-secret-value');
    expect(body).not.toContain('Bearer');
    expect(body).toContain('forbidden');
    expect(body).toContain('req-0001');
  });

  it('turns an unexpected exception into a generic internal error', async () => {
    const response = errorResponseFor(new Error('secret internal detail'), 'req-0002');
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).not.toContain('secret internal detail');
    expect(body).toContain('internal-error');
  });

  it('keeps a domain error message', async () => {
    const response = errorResponseFor(
      new GameError('illegal-move', 'That move is not legal in this position.'),
      'req-0003',
    );
    expect(response.status).toBe(422);
    const body = await response.text();
    expect(body).toContain('illegal-move');
    expect(body).toContain('That move is not legal in this position.');
  });
});

describe('SAFE_MESSAGES', () => {
  it('has a message for every error code', () => {
    for (const [code, message] of Object.entries(SAFE_MESSAGES)) {
      expect(message.length).toBeGreaterThan(0);
      expect(code.length).toBeGreaterThan(0);
    }
  });
});
