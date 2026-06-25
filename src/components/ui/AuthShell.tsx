import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import BrandMark from './BrandMark';

/**
 * Split layout for sign-in and sign-up: a full-bleed orange brand field on
 * wide screens, the Clerk form on the right. Phones get the form alone.
 */
export default function AuthShell({ title, lead, children }: { title: ReactNode; lead: string; children: ReactNode }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-primary p-12 text-on-primary">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-30 [background-image:radial-gradient(circle_at_1px_1px,#0f0f12_1px,transparent_1.4px)] [background-size:22px_22px] [mask-image:linear-gradient(to_top,black,transparent_70%)]"
        />
        <div aria-hidden="true" className="absolute -right-24 -top-24 size-96 rounded-full border-[40px] border-inverse/10" />
        <BrandMark className="relative" />
        <div className="relative max-w-md space-y-5 animate-fade-up">
          <h2 className="font-display text-display-xl font-bold tracking-[-0.03em]">{title}</h2>
          <p className="text-body-lg text-ink/80">{lead}</p>
        </div>
        <p className="relative text-caption text-ink/70">Plan · build · check · ship</p>
      </aside>

      <div className="flex flex-col bg-canvas">
        <header className="flex h-16 items-center justify-between px-4 sm:px-8">
          <Link
            href="/"
            className="inline-flex h-9 items-center gap-2 rounded-md px-2.5 -ml-2.5 text-body-sm font-medium text-ink-2 transition-colors hover:bg-primary-muted hover:text-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to Shipshape
          </Link>
          <BrandMark className="lg:hidden" />
        </header>
        <main className="flex flex-1 items-center justify-center p-4 sm:p-8 animate-fade-up">{children}</main>
      </div>
    </div>
  );
}
