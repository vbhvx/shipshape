/**
 * Simulated plans. Plans differ by usage limits only (never by feature); no money moves.
 * A limit of `null` is unlimited.
 */
export type PlanId = 'free' | 'builder' | 'team';
export type UsageMetric = 'projects' | 'builds' | 'ai';

export interface Plan {
  id: PlanId;
  name: string;
  priceCents: number;
  tagline: string;
  limits: Record<UsageMetric, number | null>;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    priceCents: 0,
    tagline: 'Try Shipshape on a few small apps.',
    limits: { projects: 3, builds: 20, ai: 60 },
  },
  builder: {
    id: 'builder',
    name: 'Builder',
    priceCents: 1900,
    tagline: 'For people who ship an app every week.',
    limits: { projects: 25, builds: 300, ai: 900 },
  },
  team: {
    id: 'team',
    name: 'Team',
    priceCents: 4900,
    tagline: 'Room for a whole team and its backlog.',
    limits: { projects: 200, builds: 2000, ai: 6000 },
  },
};

export const PLAN_ORDER: PlanId[] = ['free', 'builder', 'team'];

export const METRIC_LABELS: Record<UsageMetric, string> = {
  projects: 'Projects',
  builds: 'Builds this month',
  ai: 'AI requests this month',
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && value in PLANS;
}

export function limitFor(plan: PlanId, metric: UsageMetric): number | null {
  return PLANS[plan].limits[metric];
}

/** True when `used` has reached the plan limit for the metric. */
export function isAtLimit(plan: PlanId, metric: UsageMetric, used: number): boolean {
  const limit = limitFor(plan, metric);
  return limit !== null && used >= limit;
}

export function formatPrice(cents: number): string {
  return cents === 0 ? '$0' : `$${(cents / 100).toFixed(0)}`;
}

/** Start of the current usage window (calendar month, UTC). */
export function usagePeriodStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
