import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionApi, markSignInStarted, signInUrl, takeSignInFailure, takeSignInStarted } from './SessionApi';

const API = 'http://api.test/';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('SessionApi', () => {
  afterEach(() => {
    history.replaceState(null, '', '/');
    sessionStorage.clear();
  });

  it('reads the session with the cookie', async () => {
    const session = { configured: true, signedIn: true, name: 'Anna', email: 'anna@alpha.example' };
    const fetchFn = vi.fn(async () => json(session));

    expect(await new SessionApi(API, fetchFn).session()).toEqual(session);
    expect(fetchFn).toHaveBeenCalledWith('http://api.test/api/session', { credentials: 'include' });
  });

  it('builds the sign-in URL with the page to come back to', () => {
    expect(signInUrl(API, 'http://localhost:5173/Voidmanager-website/#/organization')).toBe(
      'http://api.test/auth/login?returnUrl=http%3A%2F%2Flocalhost%3A5173%2FVoidmanager-website%2F%23%2Forganization',
    );
  });

  it('signs out with the cookie', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    await new SessionApi(API, fetchFn).signOut();
    expect(fetchFn).toHaveBeenCalledWith('http://api.test/auth/logout', { method: 'POST', credentials: 'include' });
  });

  it('reads and clears a failed sign-in, keeping the hash route', () => {
    history.replaceState(null, '', '/app/?x=1&signin=failed#/organization');

    expect(takeSignInFailure()).toBe(true);
    expect(window.location.search).toBe('?x=1');
    expect(window.location.hash).toBe('#/organization');
    expect(takeSignInFailure()).toBe(false);
  });

  it('remembers once that the user left to sign in', () => {
    expect(takeSignInStarted()).toBe(false);
    markSignInStarted();
    expect(takeSignInStarted()).toBe(true);
    expect(takeSignInStarted()).toBe(false);
  });

  it('a reported failure also clears the started mark', () => {
    markSignInStarted();
    history.replaceState(null, '', '/app/?signin=failed#/viewer');
    expect(takeSignInFailure()).toBe(true);
    expect(takeSignInStarted()).toBe(false);
  });
});
