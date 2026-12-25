import { prisma } from '@/lib/db/prisma';
import { loadFlowContext } from '@/lib/flow/context';
import { PageHeader } from '@/components/flow/ui';
import MarkRead from './MarkRead';

export const metadata = { title: 'Notifications | Shipshape' };

export default async function NotificationsPage() {
  const { user } = await loadFlowContext();
  const items = await prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <>
      <PageHeader title="Notifications" subtitle={`${unread} unread`}>{unread > 0 && <MarkRead />}</PageHeader>
      {items.length === 0 ? (
        <p className="text-xs text-zinc-500">You are all caught up.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n.id} className={`rounded-xl border p-3 text-xs ${n.readAt ? 'border-zinc-800 bg-zinc-900/40 text-zinc-400' : 'border-zinc-600 bg-zinc-900 text-zinc-100'}`}>
              <div className="flex justify-between gap-2"><span className="font-semibold">{n.title}</span><time className="font-mono text-zinc-500" dateTime={n.createdAt.toISOString()}>{n.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</time></div>
              {n.body && <p className="mt-1 text-zinc-400">{n.body}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
