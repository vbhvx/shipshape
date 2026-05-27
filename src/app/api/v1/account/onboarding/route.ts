import { prisma } from '@/lib/db/prisma';
import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { finishOnboarding, saveOnboardingStep } from '@/lib/flow/store';
import { OnboardingSchema } from '../schemas';

export const POST = apiRoute('account.onboarding', async (req) => {
  const user = await requireClerkSession();
  await enforceRateLimit(RateLimits.account, user.id);
  const parsed = OnboardingSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Invalid onboarding data', parsed.error.flatten());

  if (parsed.data.action === 'finish') {
    const profile = await finishOnboarding(user.id);
    return Response.json({ success: true, profile });
  }
  const { name, ...data } = parsed.data.data;
  if (name) await prisma.user.update({ where: { id: user.id }, data: { name } });
  const profile = await saveOnboardingStep(user.id, parsed.data.step, data);
  return Response.json({ success: true, profile });
});
