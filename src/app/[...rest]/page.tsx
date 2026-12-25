import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

/**
 * Unknown addresses: logged-in visitors go to the dashboard, logged-out visitors to sign-in.
 * Real routes (and public files) always win over this catch-all.
 */
export default async function UnknownRoute() {
  let signedIn = false;
  if (process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY) {
    try {
      signedIn = !!(await auth()).userId;
    } catch {
      signedIn = false;
    }
  }
  redirect(signedIn ? '/dashboard' : '/sign-in');
}
