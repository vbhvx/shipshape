import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { addCard, changePlan, removeCard, setCancelAtPeriodEnd, setDefaultCard } from '@/lib/flow/store';
import { BillingSchema } from '../schemas';

/** Simulated billing: plans, cards and invoices are rows in our database; no payment provider is called. */
export const POST = apiRoute('account.billing', async (req) => {
  const user = await requireClerkSession();
  await enforceRateLimit(RateLimits.sensitive, user.id);
  const parsed = BillingSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Invalid billing request', parsed.error.flatten());
  const body = parsed.data;

  switch (body.action) {
    case 'change-plan':
      await changePlan(user.id, body.plan);
      break;
    case 'cancel':
      await setCancelAtPeriodEnd(user.id, true);
      break;
    case 'resume':
      await setCancelAtPeriodEnd(user.id, false);
      break;
    case 'add-card':
      await addCard(user.id, body);
      break;
    case 'remove-card':
      await removeCard(user.id, body.cardId);
      break;
    case 'default-card':
      await setDefaultCard(user.id, body.cardId);
      break;
  }
  return Response.json({ success: true });
});
