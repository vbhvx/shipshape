import { clerkClient } from '@clerk/nextjs/server';

/** Clerk's Backend API needs a secret key. When it is missing everything here degrades gracefully. */
export const clerkConfigured = () =>
  !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!process.env.CLERK_SECRET_KEY;

/** Revokes every active Clerk session of the user ("signs out everywhere"). Returns false when it could not. */
export async function revokeAllClerkSessions(clerkId: string): Promise<boolean> {
  if (!clerkConfigured()) return false;
  try {
    const client = await clerkClient();
    const sessions = await client.sessions.getSessionList({ userId: clerkId, status: 'active' });
    await Promise.all(sessions.data.map((s) => client.sessions.revokeSession(s.id)));
    return true;
  } catch {
    return false;
  }
}

/** Deletes the identity in Clerk. Returns false when Clerk keys are not configured or the call failed. */
export async function deleteClerkUser(clerkId: string): Promise<boolean> {
  if (!clerkConfigured()) return false;
  try {
    const client = await clerkClient();
    await client.users.deleteUser(clerkId);
    return true;
  } catch {
    return false;
  }
}
