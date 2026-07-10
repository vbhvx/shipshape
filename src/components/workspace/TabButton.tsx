import type { ReactNode } from 'react';
import { cx } from '@/components/ui/cx';

interface TabButtonProps {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** One tab in the workspace's panel tab bars: an orange underline marks the open one. */
export default function TabButton({ active, onClick, children }: TabButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        'relative flex h-full shrink-0 items-center gap-1.5 px-3 text-body-sm font-medium whitespace-nowrap transition-colors duration-200',
        'after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-primary after:transition-transform after:duration-200 after:origin-center',
        'focus-visible:outline-none focus-visible:bg-primary-muted',
        active ? 'text-ink font-semibold after:scale-x-100' : 'text-ink-2 hover:text-ink after:scale-x-0'
      )}
    >
      {children}
    </button>
  );
}
