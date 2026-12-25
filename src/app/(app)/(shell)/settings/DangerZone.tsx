'use client';

import { useState } from 'react';
import { useClerk } from '@clerk/nextjs';
import { Card, Field, Notice, btnDanger, btnGhost, inputClass, postAccount, useAction } from '@/components/flow/ui';

/** Deactivate (reversible) or delete (permanent). Typed confirmation replaces a password for Clerk accounts. */
export default function DangerZone({ email }: { email: string }) {
  const { signOut } = useClerk();
  const [confirm, setConfirm] = useState('');
  const { busy, error, message, run } = useAction();

  const act = (action: 'deactivate' | 'delete') =>
    run(async () => {
      await postAccount('/lifecycle', { action, confirm });
      await signOut({ redirectUrl: '/sign-in' });
    });

  return (
    <Card title="Deactivate or delete account">
      <p className="text-xs text-zinc-400">
        Deactivating signs you out everywhere and pauses your API keys; your projects are kept and you can reactivate by logging in.
        Deleting permanently removes your account, projects, versions and API keys. It cannot be undone.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      <Field label={`Type DELETE or ${email} to confirm`}>
        <input className={inputClass} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
      </Field>
      <div className="flex gap-2">
        <button className={btnGhost} disabled={busy || !confirm} onClick={() => act('deactivate')}>Deactivate account</button>
        <button className={btnDanger} disabled={busy || !confirm} onClick={() => act('delete')}>Delete account permanently</button>
      </div>
    </Card>
  );
}
