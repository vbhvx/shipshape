import { CheckCircle2 } from 'lucide-react';

/** A short confirmation in the top corner. Always mounted so screen readers hear each change. */
export default function Toast({ message }: { message: string | null }) {
  return (
    <div role="status" aria-live="polite" className="fixed top-20 right-4 left-4 sm:left-auto z-50 flex justify-end pointer-events-none">
      {message && (
        <div className="animate-toast-in pointer-events-auto flex items-center gap-2.5 max-w-sm rounded-lg bg-inverse text-ink-inverse px-4 py-3 text-body-sm font-medium shadow-lg">
          <CheckCircle2 className="size-4 text-primary shrink-0" aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}
    </div>
  );
}
