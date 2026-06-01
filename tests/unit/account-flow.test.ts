import { describe, expect, it } from 'vitest';
import {
  PLANS, PLAN_ORDER, isAtLimit, isPlanId, limitFor, usagePeriodStart,
} from '@/lib/flow/plans';
import {
  AUTH_PAGE_PREFIXES, decideRoute, gateRedirect, isCrossSiteMutation, isProtectedPath, safeReturnPath,
} from '@/lib/flow/rules';
import {
  bearerToken, detectCardBrand, generateApiKey, hashApiKey, looksLikeApiKey, luhnValid, matchesDeleteConfirmation,
} from '@/lib/flow/keys';
import { HELP_ARTICLES, searchArticles } from '@/lib/flow/help-articles';
import { TEMPLATES, templateHref } from '@/lib/flow/catalog';
import { OnboardingSchema, LifecycleSchema, BillingSchema, SettingsSchema } from '@/app/api/v1/account/schemas';

describe('plans: free plus two paid tiers differing by usage limits only', () => {
  it('has three plans with strictly increasing limits and price', () => {
    expect(PLAN_ORDER).toEqual(['free', 'builder', 'team']);
    for (const metric of ['projects', 'builds', 'ai'] as const) {
      const [a, b, c] = PLAN_ORDER.map((p) => limitFor(p, metric)!);
      expect(a).toBeLessThan(b);
      expect(b).toBeLessThan(c);
    }
    expect(PLANS.free.priceCents).toBe(0);
    expect(PLANS.builder.priceCents).toBeLessThan(PLANS.team.priceCents);
  });
  it('detects when a limit is reached', () => {
    expect(isAtLimit('free', 'projects', PLANS.free.limits.projects! - 1)).toBe(false);
    expect(isAtLimit('free', 'projects', PLANS.free.limits.projects!)).toBe(true);
  });
  it('validates plan ids and uses a calendar-month usage window', () => {
    expect(isPlanId('builder')).toBe(true);
    expect(isPlanId('enterprise')).toBe(false);
    expect(usagePeriodStart(new Date('2026-12-25T10:00:00Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('rules block', () => {
  it('sends a logged-out visitor on a protected page to sign-in with a return path', () => {
    expect(decideRoute({ pathname: '/billing', search: '?x=1', signedIn: false })).toEqual({ type: 'sign-in', returnTo: '/billing?x=1' });
    expect(decideRoute({ pathname: '/workspace/abc', signedIn: false }).type).toBe('sign-in');
    expect(isProtectedPath('/projects/extra')).toBe(true);
    expect(isProtectedPath('/projectsfoo')).toBe(false);
  });
  it('keeps public pages open to everyone', () => {
    for (const p of ['/', '/explore', '/pricing', '/about', '/contact', '/docs', '/sign-in', '/sign-up']) {
      expect(decideRoute({ pathname: p, signedIn: false }).type).toBe('next');
    }
  });
  it('sends a logged-in visitor on sign-in or sign-up to the dashboard', () => {
    for (const p of AUTH_PAGE_PREFIXES) {
      expect(decideRoute({ pathname: p, signedIn: true })).toEqual({ type: 'redirect', to: '/dashboard' });
    }
    expect(decideRoute({ pathname: '/sign-in/factor-one', signedIn: true }).type).toBe('redirect');
  });
  it('forces unfinished onboarding on every page, and keeps finished accounts out of it', () => {
    expect(gateRedirect({ pathname: '/dashboard', onboarded: false, deactivated: false })).toBe('/onboarding');
    expect(gateRedirect({ pathname: '/projects', onboarded: false, deactivated: false })).toBe('/onboarding');
    expect(gateRedirect({ pathname: '/onboarding', onboarded: false, deactivated: false })).toBeNull();
    expect(gateRedirect({ pathname: '/onboarding', onboarded: true, deactivated: false })).toBe('/dashboard');
    expect(gateRedirect({ pathname: '/dashboard', onboarded: true, deactivated: false })).toBeNull();
  });
  it('sends a deactivated account to reactivation', () => {
    expect(gateRedirect({ pathname: '/dashboard', onboarded: true, deactivated: true })).toBe('/reactivate');
    expect(gateRedirect({ pathname: '/reactivate', onboarded: true, deactivated: true })).toBeNull();
    expect(gateRedirect({ pathname: '/reactivate', onboarded: true, deactivated: false })).toBe('/dashboard');
  });
  it('only returns to same-site paths after login', () => {
    expect(safeReturnPath('/billing')).toBe('/billing');
    expect(safeReturnPath('https://evil.example')).toBe('/dashboard');
    expect(safeReturnPath('//evil.example')).toBe('/dashboard');
    expect(safeReturnPath(null)).toBe('/dashboard');
  });
  it('refuses cross-site state changes made with cookies but allows Bearer calls', () => {
    const base = { method: 'POST', host: 'app.example', hasBearer: false };
    expect(isCrossSiteMutation({ ...base, origin: 'https://evil.example' })).toBe(true);
    expect(isCrossSiteMutation({ ...base, origin: 'https://app.example' })).toBe(false);
    expect(isCrossSiteMutation({ ...base, origin: 'https://evil.example', hasBearer: true })).toBe(false);
    expect(isCrossSiteMutation({ ...base, method: 'GET', origin: 'https://evil.example' })).toBe(false);
    expect(isCrossSiteMutation({ ...base, origin: 'not a url' })).toBe(true);
  });
});

describe('api keys', () => {
  it('generates prefixed secrets and stores only a hash', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.secret.startsWith('shp_')).toBe(true);
    expect(a.secret).not.toBe(b.secret);
    expect(a.keyHash).toBe(hashApiKey(a.secret));
    expect(a.keyHash).not.toContain(a.secret);
    expect(a.keyHash).toHaveLength(64);
    expect(looksLikeApiKey(a.secret)).toBe(true);
    expect(looksLikeApiKey('Bearer nope')).toBe(false);
  });
  it('parses bearer headers strictly', () => {
    expect(bearerToken('Bearer shp_abc')).toBe('shp_abc');
    expect(bearerToken('bearer shp_abc')).toBe('shp_abc');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe('destructive confirmation (typed, since Clerk users may have no password)', () => {
  it('accepts DELETE or the account email only', () => {
    expect(matchesDeleteConfirmation('DELETE', 'a@b.co')).toBe(true);
    expect(matchesDeleteConfirmation('A@B.co', 'a@b.co')).toBe(true);
    expect(matchesDeleteConfirmation('delete', 'a@b.co')).toBe(false);
    expect(matchesDeleteConfirmation('', 'a@b.co')).toBe(false);
    expect(matchesDeleteConfirmation(undefined, 'a@b.co')).toBe(false);
  });
});

describe('simulated cards', () => {
  it('validates numbers with Luhn and detects brands', () => {
    expect(luhnValid('4242424242424242')).toBe(true);
    expect(luhnValid('4242424242424241')).toBe(false);
    expect(detectCardBrand('4242424242424242')).toBe('Visa');
    expect(detectCardBrand('5555555555554444')).toBe('Mastercard');
  });
});

describe('request schemas', () => {
  it('rejects unknown settings fields and bad onboarding steps', () => {
    expect(SettingsSchema.safeParse({ theme: 'dark', role: 'dev' }).success).toBe(true);
    expect(SettingsSchema.safeParse({ isAdmin: true }).success).toBe(false);
    expect(OnboardingSchema.safeParse({ action: 'save', step: 4, data: {} }).success).toBe(false);
    expect(OnboardingSchema.safeParse({ action: 'finish' }).success).toBe(true);
  });
  it('only knows the three plans and the three lifecycle actions', () => {
    expect(BillingSchema.safeParse({ action: 'change-plan', plan: 'gold' }).success).toBe(false);
    expect(LifecycleSchema.safeParse({ action: 'delete', confirm: 'DELETE' }).success).toBe(true);
    expect(LifecycleSchema.safeParse({ action: 'purge' }).success).toBe(false);
  });
});

describe('content', () => {
  it('searches help articles', () => {
    expect(searchArticles('')).toHaveLength(HELP_ARTICLES.length);
    expect(searchArticles('api key').map((a) => a.id)).toContain('api-keys');
    expect(searchArticles('zzzzqq')).toHaveLength(0);
  });
  it('builds template links that open the builder with the prompt', () => {
    for (const t of TEMPLATES) {
      const href = templateHref(t);
      expect(href.startsWith('/applications?prompt=')).toBe(true);
      expect(decodeURIComponent(href.split('=')[1])).toBe(t.prompt);
    }
  });
});
