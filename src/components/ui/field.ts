import { cx } from './cx';

/** The one text-input recipe: 44px tall, a clear orange focus ring. */
export function inputClasses(className?: string) {
  return cx(
    'w-full min-h-11 rounded-md border border-line-strong bg-surface px-3.5 text-body-sm text-ink placeholder:text-ink-3',
    'transition-[border-color,box-shadow] duration-200 ease-out',
    'hover:border-ink-3 focus:outline-none focus:border-primary focus:shadow-focus',
    'disabled:opacity-60 disabled:cursor-not-allowed',
    className
  );
}

export const labelClasses = 'block text-label font-semibold uppercase tracking-wider text-ink-2 mb-2';
