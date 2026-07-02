'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './Button';
import { cx } from './cx';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons along the bottom edge. */
  footer?: ReactNode;
  /** `alertdialog` for destructive confirmations. */
  role?: 'dialog' | 'alertdialog';
  tone?: 'default' | 'danger';
  className?: string;
}

/**
 * A modal built on the native <dialog>: the browser traps focus, closes it on
 * Escape, renders it in the top layer and returns focus to the opener.
 * Mark the control that should take focus on open with `data-autofocus`.
 */
export default function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  role = 'dialog',
  tone = 'default',
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // showModal focuses the first control (the close button); prefer the one the caller marked.
      el.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> element itself.
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx(
        'm-auto w-[calc(100%-2rem)] max-w-md rounded-xl bg-elevated p-0 text-ink shadow-lg',
        'open:animate-scale-in backdrop:animate-fade-in',
        className
      )}
    >
      {open && (
        <div className={cx('p-6 space-y-5', tone === 'danger' ? 'border-t-4 border-error rounded-xl' : 'accent-bar rounded-xl')}>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h2 id={titleId} className="font-display text-heading-lg font-semibold tracking-tight">
                {title}
              </h2>
              {description && (
                <div id={descId} className="text-body-sm text-ink-2">
                  {description}
                </div>
              )}
            </div>
            <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-2">
              <X className="size-4" />
            </IconButton>
          </div>
          {children}
          {footer && <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
