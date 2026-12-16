/**
 * Authorize REST calls to the SGM ArcGIS ImageServer using the currently logged-in
 * Experience Builder session. Never hard-code or persist a token here.
 *
 * Requests to other origins (including gis.uzspace.uz overlay proxy and download API)
 * are passed through untouched. The token is freshly read for every request, so a
 * renewed EXB session is picked up automatically without a new page load.
 */
import { readExbSessionToken } from './overlayPortalAuth';

const IMAGE_SERVER_PREFIX = /^\/image\/rest\/services\/[^/]+\/ImageServer(?:\/|$)/i;

export function isSgmImageServerUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' &&
      u.hostname.toLowerCase() === 'sgm.uzspace.uz' &&
      (u.port === '' || u.port === '443') &&
      IMAGE_SERVER_PREFIX.test(u.pathname);
  } catch {
    return false;
  }
}

/** For testability and for REST requests that require an URL with session auth. */
export function withImageServerSessionToken(url: string): string {
  if (!isSgmImageServerUrl(url)) return url;
  // Read the token at request time, not module import or widget mount time.
  const token = readExbSessionToken();
  if (!token) return url; // Missing session will cause 499, handled by caller.
  const target = new URL(url);
  target.searchParams.set('token', token); // overwrite any stale token
  return target.toString();
}

/** Same Response contract as fetch: preserves timeouts, abort signals, POST bodies. */
export function fetchImageServer(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(withImageServerSessionToken(url), init);
}
