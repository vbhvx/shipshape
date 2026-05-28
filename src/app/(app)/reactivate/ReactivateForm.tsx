'use client';

import { useClerk } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { Card, Notice, btnGhost, btnPrimary, postAccount, useAction } from '@/components/flow/ui';

export default function ReactivateForm({ email }: { email: string }) {
  const router = useRouter();
  const { signOut } = useClerk();
  const { busy, error, run } = useAction();
  return (
    <div className="min-h-screen flex items-center justify-center p-4 text-zinc-100">
      <div className="w-full max-w-md space-y-4">
        <Card title="This account is deactivated">
          <p className="text-xs text-zinc-400">{email} is deactivated. Your projects are kept, but API keys are paused. Reactivate to continue.</p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex gap-2">
            <button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await postAccount('/lifecycle', { action: 'reactivate' }); router.replace('/dashboard'); router.refresh(); })}>Reactivate and continue</button>
            <button className={btnGhost} onClick={() => signOut({ redirectUrl: '/sign-in' })}>Log out</button>
          </div>
        </Card>
      </div>
    </div>
  );
}
