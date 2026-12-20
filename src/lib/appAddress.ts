/**
 * The web app's own address (VITE_APP_URL). On Azure that is the address of the API, which shows this site
 * as well: the sign-in cookie then belongs to the site the user is on, so no browser blocks it. The static
 * web app's own address still works as a link, and sends the visitor on.
 */

/** The same page on the web app's own address, or null when the visitor is already there (or none is set). */
export function ownAddress(appUrl: string | undefined, location: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash'>): string | null {
  if (!appUrl) return null;
  const { origin } = new URL(appUrl);
  if (origin === location.origin) return null;
  return `${origin}${location.pathname}${location.search}${location.hash}`;
}
