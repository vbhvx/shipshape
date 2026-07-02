import { cx } from './cx';

export type ProjectStatusCategory = 'ready' | 'generating' | 'attention' | 'draft';

/** Groups a project's raw status into the four states the UI shows and filters by. */
export function getProjectStatusCategory(status: string): ProjectStatusCategory {
  const s = status.toLowerCase();
  if (s === 'ready' || s === 'running') return 'ready';
  if (s === 'generating' || s === 'planning') return 'generating';
  if (s === 'error') return 'attention';
  return 'draft';
}

export const STATUS_LABELS: Record<ProjectStatusCategory, string> = {
  ready: 'Ready',
  generating: 'Generating',
  attention: 'Needs attention',
  draft: 'Draft',
};

const styles: Record<ProjectStatusCategory, { pill: string; dot: string }> = {
  ready: { pill: 'bg-success-subtle text-success-ink', dot: 'bg-success' },
  generating: { pill: 'bg-warning-subtle text-warning-ink', dot: 'bg-warning animate-pulse' },
  attention: { pill: 'bg-error-subtle text-error-ink', dot: 'bg-error' },
  draft: { pill: 'bg-line-subtle text-ink-2', dot: 'bg-ink-3' },
};

/** The one status pill for a project, used on every list and header. */
export default function StatusBadge({ status, className }: { status: string; className?: string }) {
  const category = getProjectStatusCategory(status);
  const s = styles[category];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-label font-semibold whitespace-nowrap',
        s.pill,
        className
      )}
    >
      <span className={cx('size-1.5 rounded-full', s.dot)} aria-hidden="true" />
      {STATUS_LABELS[category]}
    </span>
  );
}
