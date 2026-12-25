import { clerkClient } from '@clerk/nextjs/server';
import { prisma } from '@/lib/db/prisma';
import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { clerkConfigured } from '@/lib/flow/clerk';
import { ensureAccount, updateSettings } from '@/lib/flow/store';
import { SettingsSchema } from './schemas';

export const GET = apiRoute('account.get', async () => {
  const user = await requireClerkSession();
  const account = await ensureAccount(user.id);
  return Response.json({ success: true, user, ...account });
});

/** Account settings. The display name is mirrored to Clerk when its Backend API is configured. */
export const PATCH = apiRoute('account.update', async (req) => {
  const user = await requireClerkSession();
  await enforceRateLimit(RateLimits.account, user.id);
  const parsed = SettingsSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Invalid settings', parsed.error.flatten());

  const { name, ...rest } = parsed.data;
  const profile = await updateSettings(user.id, rest);
  if (name && name !== user.name) {
    await prisma.user.update({ where: { id: user.id }, data: { name } });
    if (user.clerkId && clerkConfigured()) {
      const [firstName, ...others] = name.split(' ');
      await (await clerkClient()).users
        .updateUser(user.clerkId, { firstName, lastName: others.join(' ') || undefined })
        .catch(() => undefined);
    }
  }
  return Response.json({ success: true, profile });
});
