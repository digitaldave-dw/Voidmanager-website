/**
 * SessionApi: "Sign in with Microsoft", the Void Manager sign-in (digitaldave-dw/VoidManagerWeb,
 * Features/Access). The API keeps the account in an HTTP-only cookie, so calls send credentials and
 * signing in is a full-page redirect: `/auth/login?returnUrl=<this page>`.
 *
 *   GET  /api/session   → Session
 *   POST /auth/logout   (also disconnects Forma)
 */

export interface Session {
  /** False when the API has no Microsoft app yet: nobody can sign in. */
  configured: boolean;
  signedIn: boolean;
  name: string | null;
  email: string | null;
}

/** Where to send the browser to sign in; Microsoft brings it back to `returnUrl`. */
export function signInUrl(baseUrl: string, returnUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/auth/login?returnUrl=${encodeURIComponent(returnUrl)}`;
}

export class SessionApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async session(): Promise<Session> {
    const response = await this.fetchFn(`${this.baseUrl}/api/session`, { credentials: 'include' });
    if (!response.ok) throw new Error(`API ${response.status} on /api/session`);
    return (await response.json()) as Session;
  }

  signInUrl(returnUrl: string): string {
    return signInUrl(this.baseUrl, returnUrl);
  }

  async signOut(): Promise<void> {
    await this.fetchFn(`${this.baseUrl}/auth/logout`, { method: 'POST', credentials: 'include' });
  }
}

const STARTED_KEY = 'vm.signin.started';

/** Remembers that the user left for Microsoft, so a return without a session can be explained. */
export function markSignInStarted(): void {
  try {
    sessionStorage.setItem(STARTED_KEY, '1');
  } catch {
    // Without storage the sign-in screen just shows no explanation.
  }
}

/** Reads (and clears) the mark of markSignInStarted. */
export function takeSignInStarted(): boolean {
  try {
    const started = sessionStorage.getItem(STARTED_KEY) !== null;
    sessionStorage.removeItem(STARTED_KEY);
    return started;
  } catch {
    return false;
  }
}

/** Reads (and clears) `?signin=failed`, which the API adds when the Microsoft sign-in did not complete. */
export function takeSignInFailure(location: Location = window.location): boolean {
  const params = new URLSearchParams(location.search);
  if (!params.has('signin')) return false;
  const failed = params.get('signin') === 'failed';
  // The failure explains itself; no need to guess about cookies as well.
  if (failed) takeSignInStarted();
  params.delete('signin');
  const query = params.toString();
  history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  return failed;
}
