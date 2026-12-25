/**
 * Route rules that tie the flow together. Pure so they can be unit tested and used from the proxy.
 *
 * - logged-out + protected page  -> sign in, then return to the page
 * - logged-in + sign-in/sign-up   -> dashboard
 * (unfinished onboarding, deactivation and unknown addresses are resolved in the (app) layout,
 *  which can reach the database, and in the [...rest] catch-all page.)
 */
export const PROTECTED_PREFIXES = [
  '/dashboard',
  '/applications',
  '/projects',
  '/workspace',
  '/control-tower',
  '/settings',
  '/billing',
  '/security',
  '/help',
  '/messages',
  '/notifications',
  '/onboarding',
  '/reactivate',
] as const;

export const AUTH_PAGE_PREFIXES = ['/sign-in', '/sign-up'] as const;

const matchesPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

export const isProtectedPath = (pathname: string) =>
  PROTECTED_PREFIXES.some((p) => matchesPrefix(pathname, p));

export const isAuthPage = (pathname: string) => AUTH_PAGE_PREFIXES.some((p) => matchesPrefix(pathname, p));

export type RouteDecision =
  | { type: 'next' }
  | { type: 'redirect'; to: string }
  | { type: 'sign-in'; returnTo: string };

export function decideRoute(input: { pathname: string; search?: string; signedIn: boolean }): RouteDecision {
  const { pathname, search = '', signedIn } = input;
  if (!signedIn && isProtectedPath(pathname)) {
    return { type: 'sign-in', returnTo: pathname + search };
  }
  if (signedIn && isAuthPage(pathname)) {
    return { type: 'redirect', to: '/dashboard' };
  }
  return { type: 'next' };
}

/** Only same-site relative paths are accepted as a post-login destination. */
export function safeReturnPath(value: string | null | undefined, fallback = '/dashboard'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

/**
 * Same-origin check for state-changing API calls made with browser cookies.
 * Bearer-token calls are exempt (no ambient credentials).
 */
export function isCrossSiteMutation(input: {
  method: string;
  origin: string | null;
  host: string | null;
  hasBearer: boolean;
}): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(input.method.toUpperCase())) return false;
  if (input.hasBearer || !input.origin) return false;
  try {
    return new URL(input.origin).host !== input.host;
  } catch {
    return true;
  }
}

/**
 * Where the (app) layout sends a signed-in visitor, or null to let the page render:
 *  deactivated -> /reactivate; onboarding unfinished -> /onboarding for every page;
 *  finished accounts do not see /onboarding or /reactivate.
 */
export function gateRedirect(input: { pathname: string; onboarded: boolean; deactivated: boolean }): string | null {
  const { pathname, onboarded, deactivated } = input;
  const on = (prefix: string) => matchesPrefix(pathname, prefix);
  if (deactivated) return on('/reactivate') ? null : '/reactivate';
  if (!onboarded) return on('/onboarding') ? null : '/onboarding';
  if (on('/onboarding') || on('/reactivate')) return '/dashboard';
  return null;
}
