import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Notice } from './ui';

export const clerkReady = () => !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!process.env.CLERK_SECRET_KEY;

/** Frame for the Clerk sign-in / sign-up pages: identity itself is handled by Clerk's components. */
export default function AuthFrame({ banner, children }: { banner?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col text-zinc-100 font-sans bg-grid-crosshair relative">
      <header className="h-16 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-full flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-zinc-400 hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-zinc-900 text-xs font-medium">
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Shipshape</span>
          </Link>
          <Link href="/" className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-b from-zinc-800 to-zinc-950 border border-zinc-700 flex items-center justify-center font-black text-white text-sm select-none">S</div>
            <span className="font-bold text-zinc-100 text-sm tracking-tight">Shipshape</span>
          </Link>
        </div>
      </header>
      <main className="flex-1 flex flex-col items-center justify-center gap-4 p-4 sm:p-6 relative z-10">
        {banner}
        {clerkReady() ? (
          children
        ) : (
          <div className="max-w-sm">
            <Notice tone="error">
              Sign-in is not configured on this deployment. Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY, then reload.
            </Notice>
          </div>
        )}
      </main>
    </div>
  );
}
