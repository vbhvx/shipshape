import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Runs only against a throwaway database (TEST_DATABASE_URL); never falls back to DATABASE_URL.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testDatabaseUrl)('account flow store against real PostgreSQL', () => {
  let store: typeof import('@/lib/flow/store');
  let prisma: typeof import('@/lib/db/prisma').prisma;
  let keys: typeof import('@/lib/flow/keys');
  const created: string[] = [];

  async function makeUser(tag: string) {
    const id = `usr_flow_${tag}_${Date.now()}`;
    await prisma.user.create({ data: { id, email: `${id}@example.test`, name: tag, clerkId: `clerk_${id}` } });
    created.push(id);
    return id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    store = await import('@/lib/flow/store');
    keys = await import('@/lib/flow/keys');
    ({ prisma } = await import('@/lib/db/prisma'));
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: created } } });
  });

  it('creates a free account lazily and enforces the onboarding order', async () => {
    const id = await makeUser('onb');
    const { profile, subscription } = await store.ensureAccount(id);
    expect(profile.onboardedAt).toBeNull();
    expect(subscription.plan).toBe('free');

    await expect(store.finishOnboarding(id)).rejects.toThrow(/earlier onboarding steps/);
    await store.saveOnboardingStep(id, 1, { organization: 'Acme', role: 'Founder', pendingPlan: 'builder' });
    await store.saveOnboardingStep(id, 2, { theme: 'light' });
    await store.saveOnboardingStep(id, 3, { workspaceName: 'Acme HQ', region: 'eu-west', environment: 'staging' });
    const done = await store.finishOnboarding(id);
    expect(done.onboardedAt).not.toBeNull();

    // The plan chosen at sign-up (simulated) is applied on finish, with a simulated card and invoice.
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: id } });
    expect(sub.plan).toBe('builder');
    expect(await prisma.invoice.count({ where: { userId: id } })).toBe(1);
    expect(await prisma.paymentCard.count({ where: { userId: id } })).toBe(1);
    expect(await store.unreadCount(id)).toBeGreaterThan(0);
    await store.markNotifications(id);
    expect(await store.unreadCount(id)).toBe(0);
  });

  it('blocks new projects at the plan limit and lifts the block after an upgrade', async () => {
    const id = await makeUser('lim');
    const free = (await import('@/lib/flow/plans')).PLANS.free.limits.projects!;
    for (let i = 0; i < free; i++) {
      await prisma.project.create({ data: { id: `proj_${id}_${i}`, ownerUserId: id, name: `p${i}`, description: 'x' } });
    }
    await expect(store.enforceUsageLimit(id, 'projects')).rejects.toMatchObject({ code: 'PLAN_LIMIT_REACHED', status: 402 });
    await store.changePlan(id, 'builder');
    await expect(store.enforceUsageLimit(id, 'projects')).resolves.toBeUndefined();
    const usage = await store.getUsage(id);
    expect(usage.projects).toBe(free);
  });

  it('API keys: hashed at rest, work as Bearer, stop on revoke and on deactivation', async () => {
    const id = await makeUser('key');
    const { secret, key } = await store.createApiKey(id, 'ci');
    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: key.id } });
    expect(row.keyHash).toBe(keys.hashApiKey(secret));
    expect(JSON.stringify(row)).not.toContain(secret);

    expect(await store.authenticateApiKey(`Bearer ${secret}`)).toBe(id);
    expect(await store.authenticateApiKey(`Bearer ${secret}x`)).toBeNull();

    await store.deactivateAccount(id);
    expect(await store.authenticateApiKey(`Bearer ${secret}`)).toBeNull();
    await store.reactivateAccount(id);
    expect(await store.authenticateApiKey(`Bearer ${secret}`)).toBe(id);

    await store.revokeApiKey(id, key.id);
    expect(await store.authenticateApiKey(`Bearer ${secret}`)).toBeNull();
    await expect(store.revokeApiKey(id, key.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keys and conversations belong to their owner only', async () => {
    const a = await makeUser('ownA');
    const b = await makeUser('ownB');
    const { key } = await store.createApiKey(a, 'mine');
    await expect(store.revokeApiKey(b, key.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const thread = await store.createThread(a, 'Help', 'My preview is blank');
    await expect(store.replyToThread(b, thread.id, 'hi')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await store.replyToThread(a, thread.id, 'more detail');
    await store.setThreadStatus(a, thread.id, 'closed');
    await expect(store.replyToThread(a, thread.id, 'again')).rejects.toMatchObject({ code: 'CONFLICT' });
    await store.setThreadStatus(a, thread.id, 'open');
    await store.replyToThread(a, thread.id, 'again');
    expect(await prisma.supportMessage.count({ where: { threadId: thread.id } })).toBe(4);
  });

  it('simulated cards keep only the last four digits and a paid plan keeps one card', async () => {
    const id = await makeUser('card');
    await expect(store.addCard(id, { number: '1234 5678 9012 3456', expMonth: 12, expYear: 2099 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const card = await store.addCard(id, { number: '4242 4242 4242 4242', expMonth: 12, expYear: 2099 });
    expect(card.last4).toBe('4242');
    expect(JSON.stringify(card)).not.toContain('4242424242424242');
    await store.changePlan(id, 'team');
    await expect(store.removeCard(id, card.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await store.setCancelAtPeriodEnd(id, true);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { userId: id } })).cancelAtPeriodEnd).toBe(true);
    await store.changePlan(id, 'free');
    await expect(store.setCancelAtPeriodEnd(id, true)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('deletion removes the user and everything they own', async () => {
    const id = await makeUser('del');
    await store.ensureAccount(id);
    await store.createApiKey(id, 'k');
    await store.createThread(id, 'bye', 'bye now');
    await prisma.project.create({ data: { id: `proj_${id}`, ownerUserId: id, name: 'x', description: 'x' } });
    await prisma.auditEvent.create({ data: { userId: id, projectId: `proj_${id}`, action: 'project_created' } });

    await store.deleteAccountData(id);
    expect(await prisma.user.count({ where: { id } })).toBe(0);
    expect(await prisma.project.count({ where: { ownerUserId: id } })).toBe(0);
    expect(await prisma.apiKey.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.accountProfile.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.supportThread.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { userId: id } })).toBe(0);
  });
});
