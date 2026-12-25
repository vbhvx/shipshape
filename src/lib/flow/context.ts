import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { AuthSessionError, requireClerkSessionAllowDeactivated } from '@/lib/auth/session';
import { ensureAccount, flowStoreAvailable } from './store';
import type { User } from '@/types';

export interface FlowContext {
  user: User;
  profile: Awaited<ReturnType<typeof ensureAccount>>['profile'];
  subscription: Awaited<ReturnType<typeof ensureAccount>>['subscription'];
}

export async function currentPath(): Promise<string> {
  return (await headers()).get('x-pathname') ?? '/dashboard';
}

/** Resolves the signed-in user with their account rows, or redirects to sign-in (returning here afterwards). */
export async function loadFlowContext(): Promise<FlowContext> {
  const path = await currentPath();
  let user: User;
  try {
    user = await requireClerkSessionAllowDeactivated();
  } catch (err) {
    if (err instanceof AuthSessionError && err.status === 401) {
      redirect(`/sign-in?redirect_url=${encodeURIComponent(path)}`);
    }
    throw err;
  }
  if (!flowStoreAvailable()) {
    throw new Error('DATABASE_URL is required for the account area');
  }
  const { profile, subscription } = await ensureAccount(user.id);
  return { user, profile, subscription };
}
