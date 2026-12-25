import { currentUser } from '@clerk/nextjs/server';

export async function isEmailVerified(): Promise<boolean> {
  try {
    const u = await currentUser();
    return u?.primaryEmailAddress?.verification?.status === 'verified';
  } catch {
    return false;
  }
}
