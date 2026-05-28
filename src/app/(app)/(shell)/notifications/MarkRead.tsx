'use client';

import { useRouter } from 'next/navigation';
import { btnGhost, postAccount, useAction } from '@/components/flow/ui';

export default function MarkRead() {
  const router = useRouter();
  const { busy, run } = useAction();
  return <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await postAccount('/notifications', {}); router.refresh(); })}>Mark all read</button>;
}
