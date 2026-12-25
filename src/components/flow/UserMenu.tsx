'use client';

import { UserButton } from '@clerk/nextjs';

/** Clerk's menu handles account switching and logout; after logout the user lands on the sign-in page. */
export default function UserMenu() {
  return (
    <UserButton
      appearance={{ elements: { avatarBox: 'w-8 h-8 rounded-xl border border-zinc-700 shadow-md' } }}
    />
  );
}
