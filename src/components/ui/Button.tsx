import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { forwardRef } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'inverse';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap select-none ' +
  'transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out ' +
  'focus-visible:outline-none focus-visible:shadow-focus active:scale-[0.98] ' +
  'disabled:pointer-events-none disabled:opacity-45';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-on-primary shadow-sm hover:bg-primary-hover hover:shadow-glow active:bg-primary-active',
  secondary:
    'bg-surface text-ink border border-line-strong shadow-sm hover:border-ink hover:bg-primary-muted',
  ghost: 'text-ink-2 hover:text-ink hover:bg-primary-muted',
  danger: 'bg-error-ink text-white shadow-sm hover:brightness-110 active:brightness-95',
  inverse: 'bg-inverse text-ink-inverse hover:bg-inverse-2 shadow-sm',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-body-sm rounded-md',
  md: 'h-11 px-5 text-body-sm rounded-md',
  lg: 'h-13 px-7 text-body-md rounded-lg',
};

/** Class recipe for anything that should look like a button, including a Next <Link>. */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cx(base, variants[variant], sizes[size], className);
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, className, type = 'button', ...rest },
  ref
) {
  return <button ref={ref} type={type} className={buttonClasses({ variant, size, className })} {...rest} />;
});

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Required: an icon-only control needs a name for screen readers. Also shown as the tooltip. */
  label: string;
  children: ReactNode;
  tone?: 'default' | 'danger' | 'inverse';
  size?: 'sm' | 'md';
}

/** A square, icon-only button with an accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tone = 'default', size = 'sm', className, type = 'button', title, children, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={title ?? label}
      className={cx(
        'inline-flex items-center justify-center rounded-md shrink-0 transition-[background-color,color,transform] duration-200 ease-out',
        'focus-visible:outline-none focus-visible:shadow-focus active:scale-95 disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' ? 'size-9' : 'size-11',
        tone === 'danger' && 'text-ink-2 hover:text-error-ink hover:bg-error-subtle',
        tone === 'default' && 'text-ink-2 hover:text-ink hover:bg-primary-muted',
        tone === 'inverse' && 'text-ink-inverse-2 hover:text-ink-inverse hover:bg-white/10',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
