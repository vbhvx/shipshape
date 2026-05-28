'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Field, Notice, btnGhost, btnPrimary, inputClass, postAccount, useAction } from '@/components/flow/ui';
import { apiRequest } from '@/lib/api/client';

interface Row { id: string; name: string; prefix: string; revoked: boolean; lastUsed: string | null; created: string }

export default function ApiKeys({ initial, emailVerified }: { initial: Row[]; emailVerified: boolean }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const { busy, error, run } = useAction();

  return (
    <Card title="API keys">
      <p className="text-xs text-zinc-400">
        Send a key as <code className="font-mono">Authorization: Bearer shp_...</code> to call <code className="font-mono">/api/v1</code>. Keys are shown once and stored hashed.
      </p>
      {!emailVerified && <Notice>Verify your email in your Clerk account before creating keys.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {secret && (
        <Notice tone="success">
          Copy your new key now, it will not be shown again:
          <code className="block font-mono mt-1 break-all select-all">{secret}</code>
        </Notice>
      )}
      <form
        className="flex gap-2 items-end"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const res = await postAccount<{ secret: string }>('/api-keys', { name });
            setSecret(res.secret);
            setName('');
            router.refresh();
          });
        }}
      >
        <div className="flex-1"><Field label="Key name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="CI pipeline" required /></Field></div>
        <button className={btnPrimary} disabled={busy || !emailVerified || !name.trim()}>Create key</button>
      </form>
      <ul className="divide-y divide-zinc-800">
        {initial.length === 0 && <li className="py-2 text-xs text-zinc-500">No keys yet.</li>}
        {initial.map((k) => (
          <li key={k.id} className="py-2 flex items-center justify-between gap-2 text-xs">
            <span>
              <span className="font-medium">{k.name}</span> <span className="font-mono text-zinc-500">{k.prefix}...</span>
              <span className="block text-zinc-500">Created {k.created}{k.lastUsed ? `, last used ${k.lastUsed}` : ', never used'}{k.revoked ? ', revoked' : ''}</span>
            </span>
            {!k.revoked && (
              <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await apiRequest(`/api/v1/account/api-keys/${k.id}`, { method: 'DELETE' }); router.refresh(); })}>Revoke</button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
