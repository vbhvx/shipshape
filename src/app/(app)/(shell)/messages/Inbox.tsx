'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Field, Notice, btnGhost, btnPrimary, inputClass, postAccount, useAction } from '@/components/flow/ui';

interface Thread { id: string; subject: string; status: 'open' | 'closed'; messages: { id: string; author: string; body: string; at: string }[] }

export default function Inbox({ threads }: { threads: Thread[] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState<Record<string, string>>({});
  const call = (payload: Record<string, unknown>, after?: () => void) =>
    run(async () => { await postAccount('/support', payload); after?.(); router.refresh(); });

  return (
    <div className="space-y-6">
      {error && <Notice tone="error">{error}</Notice>}
      <Card title="New conversation">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); call({ action: 'create', subject, body }, () => { setSubject(''); setBody(''); }); }}>
          <Field label="Subject"><input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={3} /></Field>
          <Field label="Message"><textarea className={inputClass} rows={3} value={body} onChange={(e) => setBody(e.target.value)} required minLength={5} /></Field>
          <button className={btnPrimary} disabled={busy}>Send</button>
        </form>
      </Card>
      {threads.map((t) => (
        <Card key={t.id} title={`${t.subject} (${t.status})`} action={
          <button className={btnGhost} disabled={busy} onClick={() => call({ action: t.status === 'open' ? 'close' : 'reopen', threadId: t.id })}>{t.status === 'open' ? 'Close' : 'Reopen'}</button>
        }>
          <ul className="space-y-2">
            {t.messages.map((m) => (
              <li key={m.id} className={`text-xs rounded-xl p-3 ${m.author === 'user' ? 'bg-zinc-800' : 'bg-zinc-950 border border-zinc-800'}`}>
                <span className="font-mono text-[10px] text-zinc-500">{m.author === 'user' ? 'You' : 'Support'} - {m.at}</span>
                <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
              </li>
            ))}
          </ul>
          {t.status === 'open' && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); call({ action: 'reply', threadId: t.id, body: reply[t.id] ?? '' }, () => setReply({ ...reply, [t.id]: '' })); }}>
              <input className={inputClass} placeholder="Reply" value={reply[t.id] ?? ''} onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })} />
              <button className={btnPrimary} disabled={busy || !(reply[t.id] ?? '').trim()}>Reply</button>
            </form>
          )}
        </Card>
      ))}
    </div>
  );
}
