import { prisma } from '@/lib/db/prisma';
import { loadFlowContext } from '@/lib/flow/context';
import { PageHeader } from '@/components/flow/ui';
import Inbox from './Inbox';

export const metadata = { title: 'Messages | Shipshape' };

export default async function MessagesPage() {
  const { user } = await loadFlowContext();
  const threads = await prisma.supportThread.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: 'desc' },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
  return (
    <>
      <PageHeader title="Messages" subtitle="Your support conversations. This inbox is simulated: messages are saved with your account and no one answers them." />
      <Inbox
        threads={threads.map((t) => ({
          id: t.id, subject: t.subject, status: t.status as 'open' | 'closed',
          messages: t.messages.map((m) => ({ id: m.id, author: m.author, body: m.body, at: m.createdAt.toISOString().slice(0, 16).replace('T', ' ') })),
        }))}
      />
    </>
  );
}
