import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { createThread, replyToThread, setThreadStatus } from '@/lib/flow/store';
import { SupportSchema } from '../schemas';

export const POST = apiRoute('account.support', async (req) => {
  const user = await requireClerkSession();
  await enforceRateLimit(RateLimits.account, user.id);
  const parsed = SupportSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Invalid message', parsed.error.flatten());
  const body = parsed.data;

  if (body.action === 'create') {
    const thread = await createThread(user.id, body.subject, body.body);
    return Response.json({ success: true, threadId: thread.id }, { status: 201 });
  }
  if (body.action === 'reply') await replyToThread(user.id, body.threadId, body.body);
  else await setThreadStatus(user.id, body.threadId, body.action === 'close' ? 'closed' : 'open');
  return Response.json({ success: true });
});
