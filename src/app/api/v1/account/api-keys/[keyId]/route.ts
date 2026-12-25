import { requireClerkSession } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { revokeApiKey } from '@/lib/flow/store';

export const DELETE = apiRoute<{ keyId: string }>('account.apiKeys.revoke', async (_req, { params }) => {
  const user = await requireClerkSession();
  const { keyId } = await params;
  await revokeApiKey(user.id, keyId);
  return Response.json({ success: true });
});
