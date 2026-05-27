import { z } from 'zod';
import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { validationFailed } from '@/lib/http/errors';
import { markNotifications } from '@/lib/flow/store';

const Body = z.object({ id: z.string().min(1).optional() });

export const POST = apiRoute('account.notifications.read', async (req) => {
  const user = await requireClerkSession();
  const parsed = Body.safeParse((await readJsonBody(req)) ?? {});
  if (!parsed.success) throw validationFailed('Invalid request');
  await markNotifications(user.id, parsed.data.id);
  return Response.json({ success: true });
});
