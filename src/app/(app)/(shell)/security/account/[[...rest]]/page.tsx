import { UserProfile } from '@clerk/nextjs';
import { PageHeader } from '@/components/flow/ui';

export const metadata = { title: 'Account security | Shipshape' };

/** Clerk owns email verification, password, two-factor, connected accounts and sessions. */
export default function ClerkAccountPage() {
  return (
    <>
      <PageHeader title="Sign-in and security" subtitle="Password, two-factor authentication, connected accounts and active sessions are managed by Clerk." />
      <UserProfile routing="path" path="/security/account" />
    </>
  );
}
