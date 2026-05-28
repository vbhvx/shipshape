import Link from 'next/link';
import { PageHeader, Card, btnPrimary } from '@/components/flow/ui';
import HelpSearch from './HelpSearch';

export const metadata = { title: 'Help | Shipshape' };

export default function HelpPage() {
  return (
    <>
      <PageHeader title="Help and support" subtitle="Search the articles, or send us a message." />
      <HelpSearch />
      <Card title="Still stuck?">
        <p className="text-xs text-zinc-400">Open a support conversation. It is saved in Messages with your account (simulated inbox).</p>
        <Link href="/messages" className={btnPrimary}>Contact support</Link>
      </Card>
    </>
  );
}
