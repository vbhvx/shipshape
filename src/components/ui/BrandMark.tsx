import Link from 'next/link';
import { cx } from './cx';

/** The logo and wordmark. Links home unless `href` is null. */
export default function BrandMark({
  href = '/',
  label = 'Shipshape',
  className,
  compact = false,
}: {
  href?: string | null;
  label?: string;
  className?: string;
  compact?: boolean;
}) {
  const content = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a 28px static SVG needs no image optimisation */}
      <img src="/icon.svg" alt="" width={28} height={28} className="size-7 rounded-md" />
      <span className={cx('font-display text-body-md font-bold tracking-tight text-ink', compact && 'sr-only sm:not-sr-only')}>
        {label}
      </span>
    </>
  );
  if (href === null) return <span className={cx('flex items-center gap-2.5', className)}>{content}</span>;
  return (
    <Link
      href={href}
      className={cx('flex items-center gap-2.5 rounded-md transition-opacity hover:opacity-80', className)}
      aria-label={compact ? label : undefined}
    >
      {content}
    </Link>
  );
}
