import Link from 'next/link';
import { currentUser } from '@clerk/nextjs/server';
import {
  Bell, CreditCard, FolderGit2, HelpCircle, LayoutDashboard, MessageSquare, Radar, Settings, ShieldCheck, Sparkles, Wand2,
} from 'lucide-react';
import UserMenu from './UserMenu';
import { prisma } from '@/lib/db/prisma';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/applications', label: 'Builder', icon: Wand2 },
  { href: '/projects', label: 'Projects', icon: FolderGit2 },
  { href: '/explore', label: 'Templates', icon: Sparkles },
  { href: '/control-tower', label: 'Control Tower', icon: Radar },
  { href: '/notifications', label: 'Notifications', icon: Bell },
  { href: '/messages', label: 'Messages', icon: MessageSquare },
  { href: '/billing', label: 'Billing', icon: CreditCard },
  { href: '/security', label: 'Security', icon: ShieldCheck },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/help', label: 'Help', icon: HelpCircle },
];

export default async function AppShell({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [unread, clerkUser] = await Promise.all([
    prisma.notification.count({ where: { userId, readAt: null } }).catch(() => 0),
    currentUser().catch(() => null),
  ]);
  const emailUnverified = !!clerkUser && clerkUser.primaryEmailAddress?.verification?.status !== 'verified';

  return (
    <div className="min-h-screen flex flex-col md:flex-row text-zinc-100">
      <aside className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-zinc-800/80 bg-zinc-950/90 md:min-h-screen">
        <div className="flex md:flex-col gap-2 p-3 md:sticky md:top-0">
          <Link href="/dashboard" className="flex items-center gap-2.5 px-2 py-2">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-b from-zinc-800 to-zinc-950 border border-zinc-700 flex items-center justify-center font-black text-sm">S</span>
            <span className="font-bold text-sm tracking-tight">Shipshape</span>
          </Link>
          <nav aria-label="Main" className="flex md:flex-col gap-0.5 overflow-x-auto md:overflow-visible flex-1">
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-zinc-900 whitespace-nowrap">
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{label}</span>
                {href === '/notifications' && unread > 0 && (
                  <span className="ml-auto text-[10px] font-mono bg-white text-black rounded-full px-1.5">{unread}</span>
                )}
              </Link>
            ))}
          </nav>
          <div className="px-2 py-2 hidden md:block"><UserMenu /></div>
        </div>
      </aside>
      <div className="flex-1 min-w-0">
        <header className="h-14 border-b border-zinc-800/80 bg-zinc-950/90 flex items-center justify-between px-4 md:hidden">
          <span className="text-xs text-zinc-400">Shipshape</span>
          <UserMenu />
        </header>
        {emailUnverified && (
          <div role="status" className="border-b border-amber-900 bg-amber-950/40 text-amber-200 text-xs px-4 py-2">
            Your email is not verified yet. Open <Link href="/security/account" className="underline">your Clerk account</Link> to verify it; API keys need a verified email.
          </div>
        )}
        <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">{children}</main>
      </div>
    </div>
  );
}
