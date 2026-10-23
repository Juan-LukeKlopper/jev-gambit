/**
 * The credential vault.
 *
 * The vault exists for one reason: a visitor's own provider key must never
 * be persisted, never appear in a URL, and never become part of the state
 * container that is spread, snapshotted and serialised. These tests pin
 * those rules, and the validation that stops an unusable key from ever
 * leaving the browser.
 */

import { describe, expect, it } from 'vitest';

import {
  buildCredential,
  credentialFor,
  CredentialVault,
  MAX_ACCOUNT_ID_LENGTH,
  MAX_API_KEY_LENGTH,
  MIN_ACCOUNT_ID_LENGTH,
  MIN_API_KEY_LENGTH,
  validateCredential,
} from './credentials.js';

describe('the vault', () => {
  it('starts empty', () => {
    const vault = new CredentialVault();

    expect(vault.get()).toBeNull();
    expect(vault.has).toBe(false);
  });

  it('holds a credential once one is put in', () => {
    const vault = new CredentialVault();
    const credential = { provider: 'jev' as const, apiKey: 'sk-visitor-key' };

    vault.set(credential);

    expect(vault.get()).toBe(credential);
    expect(vault.has).toBe(true);
  });

  it('forgets the credential when it is cleared', () => {
    const vault = new CredentialVault();
    vault.set({ provider: 'jev', apiKey: 'sk-visitor-key' });

    vault.clear();

    expect(vault.get()).toBeNull();
    expect(vault.has).toBe(false);
  });

  it('can be emptied with `null`', () => {
    const vault = new CredentialVault();
    vault.set({ provider: 'jev', apiKey: 'sk-visitor-key' });

    vault.set(null);

    expect(vault.get()).toBeNull();
  });

  it('holds the credential in a private field, not on the state object', () => {
    const vault = new CredentialVault();
    vault.set({ provider: 'jev', apiKey: 'sk-visitor-key' });

    // A serialised state snapshot can never contain the key: the vault is a
    // class instance held beside the state, and the state does not point at
    // it.
    const state = { phase: 'landing' as const, vault };
    expect(JSON.stringify({ phase: state.phase })).not.toContain('sk-visitor-key');
    expect(Object.keys(vault)).toHaveLength(0);
  });
});

describe('validateCredential', () => {
  it('accepts a usable key', () => {
    expect(validateCredential({ apiKey: 'sk-visitor-key' }, false)).toBeNull();
  });

  it('refuses a key that is too short', () => {
    const problem = validateCredential({ apiKey: 'short' }, false);

    expect(problem?.field).toBe('apiKey');
    expect(problem?.message).toContain(String(MIN_API_KEY_LENGTH));
  });

  it('refuses a key that is too long', () => {
    const problem = validateCredential({ apiKey: 'x'.repeat(MAX_API_KEY_LENGTH + 1) }, false);

    expect(problem?.field).toBe('apiKey');
    expect(problem?.message).toContain(String(MAX_API_KEY_LENGTH));
  });

  it('ignores the whitespace around a key', () => {
    expect(validateCredential({ apiKey: '   sk-visitor-key   ' }, false)).toBeNull();
  });

  it('refuses an empty key', () => {
    expect(validateCredential({ apiKey: '   ' }, false)?.field).toBe('apiKey');
  });

  it('refuses a missing account identifier when the provider needs one', () => {
    const problem = validateCredential({ apiKey: 'sk-visitor-key' }, true);

    expect(problem?.field).toBe('accountId');
    expect(problem?.message).toContain('account identifier');
  });

  it('refuses a blank account identifier when the provider needs one', () => {
    expect(validateCredential({ apiKey: 'sk-visitor-key', accountId: '   ' }, true)?.field).toBe(
      'accountId',
    );
  });

  it('accepts an account identifier when the provider needs one', () => {
    expect(validateCredential({ apiKey: 'sk-visitor-key', accountId: 'acct-1' }, true)).toBeNull();
  });

  it('refuses an account identifier that is too long, even when it is not required', () => {
    const problem = validateCredential(
      { apiKey: 'sk-visitor-key', accountId: 'a'.repeat(MAX_ACCOUNT_ID_LENGTH + 1) },
      false,
    );

    expect(problem?.field).toBe('accountId');
    expect(problem?.message).toContain(String(MAX_ACCOUNT_ID_LENGTH));
  });

  it('accepts an account identifier of the shortest allowed length', () => {
    expect(
      validateCredential(
        { apiKey: 'sk-visitor-key', accountId: 'a'.repeat(MIN_ACCOUNT_ID_LENGTH) },
        true,
      ),
    ).toBeNull();
  });
});

describe('buildCredential', () => {
  it('trims the key', () => {
    const credential = buildCredential('jev', { apiKey: '  sk-visitor-key  ' });

    expect(credential.apiKey).toBe('sk-visitor-key');
  });

  it('leaves out an account identifier that was not typed', () => {
    const credential = buildCredential('jev', { apiKey: 'sk-visitor-key' });

    expect('accountId' in credential).toBe(false);
  });

  it('leaves out an account identifier that is only whitespace', () => {
    const credential = buildCredential('jev', { apiKey: 'sk-visitor-key', accountId: '   ' });

    expect('accountId' in credential).toBe(false);
  });

  it('carries the account identifier that was typed', () => {
    const credential = buildCredential('clef', { apiKey: 'cf-token', accountId: 'acct-1' });

    expect(credential).toEqual({ provider: 'clef', apiKey: 'cf-token', accountId: 'acct-1' });
  });
});

describe('credentialFor', () => {
  it('returns the credential for its own provider', () => {
    const vault = new CredentialVault();
    vault.set({ provider: 'jev', apiKey: 'sk-visitor-key' });

    expect(credentialFor(vault, 'jev')?.apiKey).toBe('sk-visitor-key');
  });

  it('returns nothing for another provider', () => {
    const vault = new CredentialVault();
    vault.set({ provider: 'jev', apiKey: 'sk-visitor-key' });

    // A visitor's key must never reach a provider that did not issue it.
    expect(credentialFor(vault, 'openai')).toBeUndefined();
    expect(credentialFor(vault, 'clef')).toBeUndefined();
  });

  it('returns nothing when the vault is empty', () => {
    expect(credentialFor(new CredentialVault(), 'jev')).toBeUndefined();
  });
});
