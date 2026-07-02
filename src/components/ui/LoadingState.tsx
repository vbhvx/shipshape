import { Loader2 } from 'lucide-react';
import { cx } from './cx';

/** A centred spinner with a short line of text, announced to assistive tech. */
export default function LoadingState({ label, className }: { label: string; className?: string }) {
  return (
    <div role="status" className={cx('flex flex-col items-center justify-center gap-3 py-16 text-center', className)}>
      <Loader2 className="size-7 animate-spin text-primary" aria-hidden="true" />
      <p className="text-body-sm text-ink-2">{label}</p>
    </div>
  );
}

/** Grey placeholder blocks shaped like the content that is loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('animate-pulse rounded-lg bg-line-subtle', className)} />;
}
