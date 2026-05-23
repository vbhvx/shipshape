import { prisma } from '@/lib/db/prisma';
import { ApiError } from '@/lib/http/errors';
import { PLANS, isAtLimit, limitFor, usagePeriodStart, type PlanId, type UsageMetric } from './plans';
import { bearerToken, detectCardBrand, generateApiKey, hashApiKey, looksLikeApiKey, luhnValid } from './keys';

/**
 * Account-flow data access. Identity (signup, login, 2FA, recovery, sessions) belongs to Clerk;
 * everything here is keyed by the app user id, which maps to the Clerk user id through users.clerkId.
 * All of this needs Postgres: callers use `flowStoreAvailable()` where the JSON dev store may be active.
 */

export const flowStoreAvailable = () => !!process.env.DATABASE_URL;

const MAX_ACTIVE_KEYS = 10;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- account & onboarding

export async function ensureAccount(userId: string) {
  const periodEnd = new Date(Date.now() + 30 * DAY_MS);
  const [profile, subscription] = await Promise.all([
    prisma.accountProfile.upsert({ where: { userId }, create: { userId }, update: {} }),
    prisma.subscription.upsert({ where: { userId }, create: { userId, periodEnd }, update: {} }),
  ]);
  return { profile, subscription };
}

export const ONBOARDING_STEPS = 4;

export interface OnboardingInput {
  organization?: string;
  role?: string;
  stack?: string;
  theme?: string;
  notifyProduct?: boolean;
  notifyBuilds?: boolean;
  notifyBilling?: boolean;
  workspaceName?: string;
  region?: string;
  environment?: string;
  defaultModel?: string;
  pendingPlan?: string | null;
}

export async function saveOnboardingStep(userId: string, step: number, data: OnboardingInput) {
  await ensureAccount(userId);
  const profile = await prisma.accountProfile.findUniqueOrThrow({ where: { userId } });
  if (profile.onboardedAt) return profile;
  // Steps are forced in order: you cannot jump past the step you have not saved.
  const next = Math.min(ONBOARDING_STEPS, Math.max(profile.onboardingStep, step + 1));
  return prisma.accountProfile.update({ where: { userId }, data: { ...data, onboardingStep: next } });
}

export async function finishOnboarding(userId: string) {
  const { profile } = await ensureAccount(userId);
  if (profile.onboardedAt) return profile;
  if (profile.onboardingStep < ONBOARDING_STEPS) {
    throw new ApiError('CONFLICT', 'Complete the earlier onboarding steps first');
  }
  const updated = await prisma.accountProfile.update({
    where: { userId },
    data: { onboardedAt: new Date(), pendingPlan: null },
  });
  await notify(userId, 'success', 'Welcome to Shipshape', 'Onboarding is done. Start with a template or describe an app.');
  if (profile.pendingPlan && profile.pendingPlan !== 'free' && profile.pendingPlan in PLANS) {
    await changePlan(userId, profile.pendingPlan as PlanId);
  }
  return updated;
}

export interface SettingsInput {
  organization?: string;
  role?: string;
  language?: string;
  timezone?: string;
  theme?: string;
  notifyProduct?: boolean;
  notifyBuilds?: boolean;
  notifyBilling?: boolean;
  workspaceName?: string;
  region?: string;
  environment?: string;
  stack?: string;
  defaultModel?: string;
}

export async function updateSettings(userId: string, data: SettingsInput) {
  await ensureAccount(userId);
  return prisma.accountProfile.update({ where: { userId }, data });
}

// ---------------------------------------------------------------- usage & limits

export async function getUsage(userId: string, now = new Date()) {
  const since = usagePeriodStart(now);
  const [projects, builds, ai] = await Promise.all([
    prisma.project.count({ where: { ownerUserId: userId, archivedAt: null } }),
    prisma.generationRun.count({ where: { project: { ownerUserId: userId }, startedAt: { gte: since } } }),
    prisma.auditEvent.count({
      where: {
        userId,
        createdAt: { gte: since },
        action: { in: ['plan_requested', 'generation_started', 'modification_started'] },
      },
    }),
  ]);
  return { projects, builds, ai } satisfies Record<UsageMetric, number>;
}

/**
 * Throws a 402 PLAN_LIMIT_REACHED error when the user's plan has no room left. Limits are usage
 * limits only. Fails open (no check) when Postgres is not configured, e.g. the local JSON store.
 */
export async function enforceUsageLimit(userId: string, metric: UsageMetric) {
  if (!flowStoreAvailable()) return;
  const { subscription } = await ensureAccount(userId);
  const plan = subscription.plan as PlanId;
  const usage = await getUsage(userId);
  if (isAtLimit(plan, metric, usage[metric])) {
    const limit = limitFor(plan, metric);
    throw new ApiError('PLAN_LIMIT_REACHED', `Your ${PLANS[plan].name} plan allows ${limit} ${metric === 'projects' ? 'projects' : metric === 'builds' ? 'builds per month' : 'AI requests per month'}. Upgrade in Billing to continue.`, {
      extra: { metric, limit, used: usage[metric], plan },
    });
  }
}

// ---------------------------------------------------------------- API keys

export async function createApiKey(userId: string, name: string) {
  const active = await prisma.apiKey.count({ where: { userId, revokedAt: null } });
  if (active >= MAX_ACTIVE_KEYS) {
    throw new ApiError('CONFLICT', `You can have at most ${MAX_ACTIVE_KEYS} active API keys`);
  }
  const { secret, prefix, keyHash } = generateApiKey();
  const row = await prisma.apiKey.create({ data: { userId, name, prefix, keyHash } });
  await notify(userId, 'info', 'API key created', `Key "${name}" (${prefix}...) can now call the Shipshape API.`);
  return { secret, key: publicKey(row) };
}

export const publicKey = (k: { id: string; name: string; prefix: string; lastUsedAt: Date | null; revokedAt: Date | null; createdAt: Date }) => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  lastUsedAt: k.lastUsedAt,
  revokedAt: k.revokedAt,
  createdAt: k.createdAt,
});

export async function listApiKeys(userId: string) {
  const rows = await prisma.apiKey.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return rows.map(publicKey);
}

export async function revokeApiKey(userId: string, keyId: string) {
  const res = await prisma.apiKey.updateMany({ where: { id: keyId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (res.count === 0) throw new ApiError('NOT_FOUND', 'API key not found');
}

/** Resolves a `Bearer shp_...` header to an app user id; revoked keys and deactivated accounts fail. */
export async function authenticateApiKey(authorization: string | null): Promise<string | null> {
  const token = bearerToken(authorization);
  if (!looksLikeApiKey(token)) return null;
  const key = await prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(token) },
    include: { user: { include: { accountProfile: true } } },
  });
  if (!key || key.revokedAt) return null;
  if (key.user.accountProfile?.deactivatedAt) return null;
  // Best-effort bookkeeping; never fail the request because of it.
  prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return key.userId;
}

// ---------------------------------------------------------------- billing (simulated)

export async function changePlan(userId: string, plan: PlanId) {
  const { subscription } = await ensureAccount(userId);
  if (plan !== 'free') {
    const cards = await prisma.paymentCard.count({ where: { userId } });
    if (cards === 0 && subscription.plan !== plan) {
      // Simulated checkout still needs a simulated card on file, like a real one would.
      await prisma.paymentCard.create({
        data: { userId, brand: 'Visa', last4: '4242', expMonth: 12, expYear: new Date().getFullYear() + 3, isDefault: true },
      });
    }
  }
  const periodStart = new Date();
  const updated = await prisma.subscription.update({
    where: { userId },
    data: { plan, status: 'active', cancelAtPeriodEnd: false, periodStart, periodEnd: new Date(periodStart.getTime() + 30 * DAY_MS) },
  });
  if (plan !== 'free' && subscription.plan !== plan) {
    const count = await prisma.invoice.count({ where: { userId } });
    await prisma.invoice.create({
      data: {
        userId,
        number: `SIM-${Date.now().toString(36).toUpperCase()}-${count + 1}`,
        plan,
        amountCents: PLANS[plan].priceCents,
        description: `${PLANS[plan].name} plan, 30 days (simulated, no charge)`,
      },
    });
  }
  if (subscription.plan !== plan) {
    await notify(userId, 'info', 'Plan changed', `You are now on the ${PLANS[plan].name} plan.`);
  }
  return updated;
}

export async function setCancelAtPeriodEnd(userId: string, cancel: boolean) {
  const { subscription } = await ensureAccount(userId);
  if (subscription.plan === 'free') throw new ApiError('CONFLICT', 'The Free plan has nothing to cancel');
  return prisma.subscription.update({ where: { userId }, data: { cancelAtPeriodEnd: cancel } });
}

export async function addCard(userId: string, input: { number: string; expMonth: number; expYear: number }) {
  const digits = input.number.replace(/[\s-]/g, '');
  if (!luhnValid(digits)) throw new ApiError('VALIDATION_FAILED', 'Enter a valid card number (try 4242 4242 4242 4242)');
  const now = new Date();
  if (input.expMonth < 1 || input.expMonth > 12 || input.expYear < now.getFullYear() || (input.expYear === now.getFullYear() && input.expMonth < now.getMonth() + 1)) {
    throw new ApiError('VALIDATION_FAILED', 'The card has expired');
  }
  const first = (await prisma.paymentCard.count({ where: { userId } })) === 0;
  // Only brand and the last four digits are stored; the number itself is discarded.
  return prisma.paymentCard.create({
    data: { userId, brand: detectCardBrand(digits), last4: digits.slice(-4), expMonth: input.expMonth, expYear: input.expYear, isDefault: first },
  });
}

export async function removeCard(userId: string, cardId: string) {
  const { subscription } = await ensureAccount(userId);
  const cards = await prisma.paymentCard.findMany({ where: { userId } });
  if (!cards.some((c) => c.id === cardId)) throw new ApiError('NOT_FOUND', 'Card not found');
  if (subscription.plan !== 'free' && cards.length === 1) {
    throw new ApiError('CONFLICT', 'A paid plan needs a card on file. Switch to Free first.');
  }
  await prisma.paymentCard.delete({ where: { id: cardId } });
  const remaining = cards.filter((c) => c.id !== cardId);
  if (remaining.length && !remaining.some((c) => c.isDefault)) {
    await prisma.paymentCard.update({ where: { id: remaining[0].id }, data: { isDefault: true } });
  }
}

export async function setDefaultCard(userId: string, cardId: string) {
  const card = await prisma.paymentCard.findFirst({ where: { id: cardId, userId } });
  if (!card) throw new ApiError('NOT_FOUND', 'Card not found');
  await prisma.$transaction([
    prisma.paymentCard.updateMany({ where: { userId }, data: { isDefault: false } }),
    prisma.paymentCard.update({ where: { id: cardId }, data: { isDefault: true } }),
  ]);
}

// ---------------------------------------------------------------- notifications

export async function notify(userId: string, kind: string, title: string, body = '') {
  try {
    await prisma.notification.create({ data: { userId, kind, title, body } });
  } catch {
    // A missed notification must never break the action that caused it.
  }
}

export const unreadCount = (userId: string) => prisma.notification.count({ where: { userId, readAt: null } });

export async function markNotifications(userId: string, id?: string) {
  await prisma.notification.updateMany({ where: { userId, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
}

// ---------------------------------------------------------------- support

export async function createThread(userId: string, subject: string, body: string) {
  const thread = await prisma.supportThread.create({
    data: {
      userId,
      subject,
      messages: {
        create: [
          { author: 'user', body },
          { author: 'support', body: 'Thanks for writing in. This is a simulated inbox: no human reads it, but your message is saved with your account.' },
        ],
      },
    },
  });
  await notify(userId, 'info', 'Support request received', subject);
  return thread;
}

async function ownThread(userId: string, threadId: string) {
  const thread = await prisma.supportThread.findFirst({ where: { id: threadId, userId } });
  if (!thread) throw new ApiError('NOT_FOUND', 'Conversation not found');
  return thread;
}

export async function replyToThread(userId: string, threadId: string, body: string) {
  const thread = await ownThread(userId, threadId);
  if (thread.status === 'closed') throw new ApiError('CONFLICT', 'Reopen the conversation to reply');
  await prisma.supportMessage.create({ data: { threadId, author: 'user', body } });
  await prisma.supportThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } });
}

export async function setThreadStatus(userId: string, threadId: string, status: 'open' | 'closed') {
  await ownThread(userId, threadId);
  await prisma.supportThread.update({ where: { id: threadId }, data: { status } });
}

// ---------------------------------------------------------------- lifecycle

export async function deactivateAccount(userId: string) {
  await ensureAccount(userId);
  await prisma.accountProfile.update({ where: { userId }, data: { deactivatedAt: new Date() } });
}

export async function reactivateAccount(userId: string) {
  await prisma.accountProfile.update({ where: { userId }, data: { deactivatedAt: null } });
  await notify(userId, 'success', 'Welcome back', 'Your account is active again. Existing API keys work again.');
}

/** Permanently removes the user and everything owned by them (projects cascade through the schema). */
export async function deleteAccountData(userId: string) {
  await prisma.$transaction([
    prisma.agentRun.deleteMany({ where: { ownerUserId: userId } }),
    prisma.evalRun.deleteMany({ where: { ownerUserId: userId } }),
    prisma.evalSuite.deleteMany({ where: { ownerUserId: userId } }),
    prisma.auditEvent.deleteMany({ where: { userId } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}

// ---------------------------------------------------------------- dashboard

export interface ChecklistItem { key: string; title: string; description: string; href: string; done: boolean }

export async function getChecklist(userId: string, emailVerified: boolean): Promise<ChecklistItem[]> {
  const [profile, projects, runs, exported, keys] = await Promise.all([
    prisma.accountProfile.findUnique({ where: { userId } }),
    prisma.project.count({ where: { ownerUserId: userId } }),
    prisma.generationRun.count({ where: { project: { ownerUserId: userId } } }),
    prisma.auditEvent.count({ where: { userId, action: 'project_exported' } }),
    prisma.apiKey.count({ where: { userId } }),
  ]);
  return [
    { key: 'workspace', title: 'Set up your workspace', description: 'Name it and pick a region and environment.', href: '/settings', done: !!profile?.workspaceName },
    { key: 'email', title: 'Verify your email', description: 'Needed to create API keys.', href: '/security/account', done: emailVerified },
    { key: 'project', title: 'Create your first project', description: 'Describe an app or start from a template.', href: '/applications', done: projects > 0 },
    { key: 'generate', title: 'Generate an app', description: 'Run a build and open the live preview.', href: '/projects', done: runs > 0 },
    { key: 'export', title: 'Export the source', description: 'Download a project as a zip.', href: '/projects', done: exported > 0 },
    { key: 'key', title: 'Create an API key', description: 'Call the Shipshape API from your own tools.', href: '/security', done: keys > 0 },
  ];
}

export async function getDashboardData(userId: string) {
  const [usage, unread, openThreads, recentProjects, recentEvents] = await Promise.all([
    getUsage(userId),
    unreadCount(userId),
    prisma.supportThread.count({ where: { userId, status: 'open' } }),
    prisma.project.findMany({ where: { ownerUserId: userId, archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, name: true, status: true, updatedAt: true } }),
    prisma.auditEvent.findMany({ where: { userId, createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) } }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, action: true, createdAt: true } }),
  ]);
  return { usage, unread, openThreads, recentProjects, recentEvents };
}
