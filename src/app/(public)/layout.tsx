import Link from 'next/link';

const NAV = [
  { href: '/explore', label: 'Explore' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/docs', label: 'Docs' },
  { href: '/about', label: 'About' },
  { href: '/contact', label: 'Contact' },
];

/** Public marketing pages. Logged-out and logged-in visitors see the same pages. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col text-zinc-100">
      <header className="h-16 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-b from-zinc-800 to-zinc-950 border border-zinc-700 flex items-center justify-center font-black text-sm">S</span>
            <span className="font-bold text-sm tracking-tight">Shipshape</span>
          </Link>
          <nav aria-label="Public" className="hidden sm:flex gap-1">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-zinc-900">{n.label}</Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/sign-in" className="px-3 py-1.5 rounded-xl text-xs text-zinc-300 hover:bg-zinc-900">Log in</Link>
            <Link href="/sign-up" className="px-3.5 py-1.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200">Sign up</Link>
          </div>
        </div>
      </header>
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 space-y-8">{children}</main>
      <footer className="border-t border-zinc-800/80 bg-zinc-950/90">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500">
          <span>Shipshape</span>
          <nav aria-label="Footer" className="flex flex-wrap gap-4">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="hover:text-white">{n.label}</Link>)}
          </nav>
        </div>
      </footer>
    </div>
  );
}
