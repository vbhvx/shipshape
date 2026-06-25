'use client';

import { Suspense, useEffect, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Show, UserButton } from '@clerk/nextjs';
import { Menu, X } from 'lucide-react';
import BrandMark from './BrandMark';
import { buttonClasses, IconButton } from './Button';
import { cx } from './cx';

export interface NavItem {
  href: string;
  label: string;
}

export const APP_NAV: NavItem[] = [
  { href: '/projects', label: 'Projects' },
  { href: '/applications', label: 'New project' },
  { href: '/docs', label: 'Docs' },
];

export const userButtonAppearance = {
  elements: { avatarBox: 'size-8 rounded-md ring-1 ring-line-strong' },
};

interface AppHeaderProps {
  nav?: NavItem[];
  /** The primary call to action on the right (hidden in the mobile drawer's header row). */
  cta?: ReactNode;
  /** Extra items placed after the nav, before the account button. */
  children?: ReactNode;
  /** Show the account button or a sign-in link. */
  account?: boolean;
  className?: string;
}

/**
 * The app's top bar: logo, links, primary action and account.
 * Below 768px the links fold into an accessible drawer.
 *
 * It reads the URL (usePathname) to mark the current link, which is runtime data, so
 * it streams inside Suspense; the fallback is the same bar without links so nothing shifts.
 */
export default function AppHeader(props: AppHeaderProps) {
  return (
    <Suspense
      fallback={
        <header className="sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center px-4 sm:px-6 lg:px-8">
            <BrandMark />
          </div>
        </header>
      }
    >
      <AppHeaderBar {...props} />
    </Suspense>
  );
}

function AppHeaderBar({ nav = APP_NAV, cta, children, account = true, className }: AppHeaderProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const drawerId = useId();

  // A link in the drawer navigates, so close the drawer when the route changes.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');

  return (
    <header
      className={cx(
        'sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur-md supports-[backdrop-filter]:bg-canvas/75',
        className
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-8">
          <BrandMark />
          <nav aria-label="Main" className="hidden md:block">
            <ul className="flex items-center gap-1">
              {nav.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive(item.href) ? 'page' : undefined}
                    className={cx(
                      'relative inline-flex h-9 items-center rounded-md px-3 text-label font-semibold uppercase tracking-wider transition-colors',
                      'after:absolute after:inset-x-3 after:-bottom-[15px] after:h-[3px] after:rounded-full after:bg-primary after:origin-left after:transition-transform after:duration-200',
                      isActive(item.href)
                        ? 'text-ink after:scale-x-100'
                        : 'text-ink-2 hover:text-ink after:scale-x-0 hover:after:scale-x-50'
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {children}
          {cta && <div className="hidden sm:block">{cta}</div>}
          {account && (
            <>
              <Show when="signed-in">
                <UserButton userProfileMode="navigation" userProfileUrl="/settings" appearance={userButtonAppearance} />
              </Show>
              <Show when="signed-out">
                <Link href="/sign-in" className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
                  Sign in
                </Link>
              </Show>
            </>
          )}
          <IconButton
            label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls={drawerId}
            onClick={() => setOpen((v) => !v)}
            className="md:hidden"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </IconButton>
        </div>
      </div>

      {/* mobile drawer */}
      <div
        id={drawerId}
        hidden={!open}
        className="md:hidden border-t border-line bg-canvas animate-fade-in"
      >
        <nav aria-label="Main" className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
          <ul className="flex flex-col">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  className={cx(
                    'flex h-12 items-center border-l-[3px] pl-4 font-display text-heading-md font-semibold transition-colors',
                    isActive(item.href) ? 'border-primary text-ink' : 'border-transparent text-ink-2 hover:text-ink'
                  )}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          {cta && <div className="pt-3 pb-1 sm:hidden [&>*]:w-full">{cta}</div>}
        </nav>
      </div>
    </header>
  );
}

/** The slim footer shared by the app's list pages. */
export function AppFooter() {
  return (
    <footer className="border-t border-line bg-canvas">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 text-body-sm text-ink-2 sm:flex-row sm:px-6 lg:px-8">
        <BrandMark />
        <nav aria-label="Footer">
          <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            {[
              { href: '/', label: 'Home' },
              { href: '/docs', label: 'Docs' },
              { href: '/pricing', label: 'Pricing' },
              { href: '/contact', label: 'Contact' },
              { href: '/settings', label: 'Settings' },
            ].map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="hover:text-ink underline-offset-4 hover:underline decoration-primary decoration-2">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
