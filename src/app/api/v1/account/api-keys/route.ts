import { hasVerifiedEmail, requireClerkSession } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { forbidden, validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { createApiKey, listApiKeys } from '@/lib/flow/store';
import { ApiKeySchema } from '../schemas';

export const GET = apiRoute('account.apiKeys.list', async () => {
  const user = await requireClerkSession();
  return Response.json({ success: true, keys: await listApiKeys(user.id) });
});

/** Creating a key needs a verified email. The secret is returned once and never stored. */
export const POST = apiRoute('account.apiKeys.create', async (req) => {
  const user = await requireClerkSession();
  await enforceRateLimit(RateLimits.sensitive, user.id);
  if (!(await hasVerifiedEmail())) throw forbidden('Verify your email before creating API keys');
  const parsed = ApiKeySchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Give the key a name', parsed.error.flatten());
  const { secret, key } = await createApiKey(user.id, parsed.data.name);
  return Response.json({ success: true, secret, key }, { status: 201 });
});
