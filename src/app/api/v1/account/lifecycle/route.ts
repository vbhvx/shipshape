import { requireClerkSession, requireClerkSessionAllowDeactivated } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { badRequest, validationFailed } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { deleteClerkUser, revokeAllClerkSessions } from '@/lib/flow/clerk';
import { matchesDeleteConfirmation } from '@/lib/flow/keys';
import { deactivateAccount, deleteAccountData, reactivateAccount } from '@/lib/flow/store';
import { LifecycleSchema } from '../schemas';

/**
 * Deactivate (data kept, sessions revoked, API keys stop), reactivate, or delete forever.
 * Clerk accounts may have no password (OAuth), so destructive actions use a typed confirmation:
 * the word DELETE or the account email.
 */
export const POST = apiRoute('account.lifecycle', async (req) => {
  const parsed = LifecycleSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw validationFailed('Invalid request', parsed.error.flatten());
  const { action, confirm } = parsed.data;

  if (action === 'reactivate') {
    const user = await requireClerkSessionAllowDeactivated();
    await reactivateAccount(user.id);
    return Response.json({ success: true });
  }

  const user = action === 'delete' ? await requireClerkSessionAllowDeactivated() : await requireClerkSession();
  await enforceRateLimit(RateLimits.sensitive, user.id);
  if (!matchesDeleteConfirmation(confirm, user.email)) {
    throw badRequest(`Type DELETE or your email (${user.email}) to confirm`);
  }

  if (action === 'deactivate') {
    await deactivateAccount(user.id);
    const revoked = user.clerkId ? await revokeAllClerkSessions(user.clerkId) : false;
    return Response.json({ success: true, signedOutEverywhere: revoked });
  }

  // delete: remove app data first, then the Clerk identity (when its Backend API is configured).
  await deleteAccountData(user.id);
  const identityDeleted = user.clerkId ? await deleteClerkUser(user.clerkId) : false;
  return Response.json({ success: true, identityDeleted });
});
