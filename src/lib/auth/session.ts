import { auth, currentUser } from '@clerk/nextjs/server';
import { headers } from 'next/headers';
import { db } from '@/lib/db';
import { flowStoreAvailable } from '@/lib/flow/store';
import { notFound } from '@/lib/http/errors';
import type { User } from '@/types';

export class AuthSessionError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'AuthSessionError';
  }
}

/**
 * Resolves the authenticated Clerk identity to a Shipshape user.
 *
 * Never falls back to the legacy demo user.
 * Never links an existing account by email alone.
 */
export async function requireAuth(): Promise<User> {
  const keyUser = await resolveApiKeyUser();
  if (keyUser) {
    return keyUser;
  }
  return requireClerkSession();
}

/** `Authorization: Bearer shp_...` (an API key created in Security). Null when no key was sent. */
async function resolveApiKeyUser(): Promise<User | null> {
  let authorization: string | null = null;
  try {
    authorization = (await headers()).get('authorization');
  } catch {
    return null; // not inside a request scope
  }
  if (!authorization || !flowStoreAvailable()) return null;
  const { authenticateApiKey } = await import('@/lib/flow/store');
  const userId = await authenticateApiKey(authorization);
  if (!userId) {
    throw new AuthSessionError('Invalid or revoked API key', 401);
  }
  const user = await db.getUser(userId);
  if (!user) throw new AuthSessionError('Invalid or revoked API key', 401);
  return user;
}

/**
 * Cookie session only (Clerk). Account management (keys, billing, deletion) uses this so an API key
 * can never manage keys or the account itself. Rejects deactivated accounts.
 */
export async function requireClerkSession(): Promise<User> {
  const user = await resolveClerkUser();
  if (flowStoreAvailable()) {
    const { prisma } = await import('@/lib/db/prisma');
    const profile = await prisma.accountProfile.findUnique({ where: { userId: user.id }, select: { deactivatedAt: true } });
    if (profile?.deactivatedAt) {
      throw new AuthSessionError('This account is deactivated. Reactivate it to continue.', 403);
    }
  }
  return user;
}

/** Account endpoints that must work for a deactivated user (reactivate, delete). */
export async function requireClerkSessionAllowDeactivated(): Promise<User> {
  return resolveClerkUser();
}

/** True when the signed-in Clerk user's primary email is verified (needed to create API keys). */
export async function hasVerifiedEmail(): Promise<boolean> {
  const clerkUser = await currentUser();
  return clerkUser?.primaryEmailAddress?.verification?.status === 'verified';
}

async function resolveClerkUser(): Promise<User> {
  const { userId } = await auth();

  if (!userId) {
    throw new AuthSessionError('Authentication required', 401);
  }

  // Existing Shipshape account for this Clerk identity.
  const existingUser = await db.getUserByClerkId(userId);

  if (existingUser) {
    return existingUser;
  }

  // First sign-in: provision a Shipshape user from Clerk.
  const clerkUser = await currentUser();

  if (!clerkUser || clerkUser.id !== userId) {
    throw new AuthSessionError(
      'Unable to verify the authenticated account',
      401
    );
  }

  const primaryEmail = clerkUser.primaryEmailAddress;

  if (
    !primaryEmail ||
    primaryEmail.verification?.status !== 'verified'
  ) {
    throw new AuthSessionError(
      'A verified primary email address is required',
      403
    );
  }

  const name = [
    clerkUser.firstName,
    clerkUser.lastName,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  try {
    return await db.createUser({
      clerkId: userId,
      email: primaryEmail.emailAddress,
      name: name || primaryEmail.emailAddress,
      ...(clerkUser.imageUrl
        ? { avatarUrl: clerkUser.imageUrl }
        : {}),
    });
  } catch {
    // Another concurrent request may have provisioned this identity.
    const concurrentlyCreatedUser =
      await db.getUserByClerkId(userId);

    if (concurrentlyCreatedUser) {
      return concurrentlyCreatedUser;
    }

    // Do not silently link a pre-existing account by email.
    throw new AuthSessionError(
      'Unable to provision this account. Please contact support if the problem persists.',
      409
    );
  }
}

/**
 * Returns a project only when it belongs to the supplied user.
 * Returns null for both missing and unauthorized projects.
 */
export async function getOwnedProject(
  projectId: string,
  userId: string
) {
  const project = await db.getProject(projectId);

  if (!project || project.ownerUserId !== userId) {
    return null;
  }

  return project;
}

/**
 * Like `getOwnedProject`, but throws a 404 `ApiError` for route handlers.
 * Unauthorized and missing projects are indistinguishable to the caller, so
 * project IDs cannot be enumerated across tenants.
 */
export async function requireOwnedProject(projectId: string, userId: string) {
  const project = await getOwnedProject(projectId, userId);
  if (!project) {
    throw notFound('Project not found');
  }
  return project;
}

/** Resolves a generation run only when its project belongs to the user. */
export async function requireOwnedRun(runId: string, userId: string) {
  const run = await db.getGenerationRun(runId);
  if (!run || !(await getOwnedProject(run.projectId, userId))) {
    throw notFound('Generation run not found');
  }
  return run;
}

/** Resolves a version only when it belongs to the given (already authorized) project. */
export async function requireProjectVersion(projectId: string, versionId: string, label = 'Version') {
  const version = await db.getVersion(versionId);
  if (!version || version.projectId !== projectId) {
    throw notFound(`${label} not found`);
  }
  return version;
}
