import { AlertCircle } from 'lucide-react';
import { Button } from './Button';
import { cx } from './cx';

interface ErrorStateProps {
  title: string;
  message: string;
  /** Shown as the button when the failed action can be retried. */
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/** The app's one failure block: what failed, why, and how to recover. */
export default function ErrorState({ title, message, onRetry, retryLabel = 'Try again', className = '' }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cx(
        'animate-fade-up mx-auto w-full max-w-md rounded-xl border border-line bg-surface p-8 sm:p-10 text-center shadow-md space-y-4',
        className
      )}
    >
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary-subtle text-primary-ink">
        <AlertCircle className="size-6" aria-hidden="true" />
      </div>
      <div className="space-y-1.5">
        <h3 className="font-display text-heading-md font-semibold">{title}</h3>
        <p className="text-body-sm text-ink-2">{message}</p>
      </div>
      {onRetry && (
        <Button variant="primary" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
