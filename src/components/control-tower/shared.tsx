import type { Budgets, Usage } from '@/modules/agents/types';

export const STATUS_STYLE: Record<string, string> = {
  QUEUED: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  RUNNING: 'bg-sky-950 text-sky-300 border-sky-800',
  SUCCEEDED: 'bg-emerald-950 text-emerald-300 border-emerald-800',
  FAILED: 'bg-rose-950 text-rose-300 border-rose-800',
  KILLED: 'bg-zinc-900 text-zinc-300 border-zinc-600',
  BUDGET_EXCEEDED: 'bg-amber-950 text-amber-300 border-amber-800',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-mono ${STATUS_STYLE[status] ?? STATUS_STYLE.QUEUED}`}>
      {status.replace('_', ' ').toLowerCase()}
    </span>
  );
}

export const DIMENSIONS: Array<{ usage: keyof Usage; budget: keyof Budgets; label: string; format?: (n: number) => string }> = [
  { usage: 'tokens', budget: 'maxTokens', label: 'Tokens' },
  { usage: 'costMicroUsd', budget: 'maxCostMicroUsd', label: 'Spend', format: (n) => `$${(n / 1_000_000).toFixed(4)}` },
  { usage: 'modelCalls', budget: 'maxModelCalls', label: 'Model calls' },
  { usage: 'toolCalls', budget: 'maxToolCalls', label: 'Tool calls' },
  { usage: 'attempts', budget: 'maxAttempts', label: 'Attempts' },
  { usage: 'outputBytes', budget: 'maxOutputBytes', label: 'Output', format: (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`) },
];

/** One budget dimension: used / limit with a bar. Amber from 80%, red when exhausted. */
export function BudgetMeter({ label, used, max, format = String }: { label: string; used: number; max: number; format?: (n: number) => string }) {
  const pct = max > 0 ? Math.min(100, (used / max) * 100) : 0;
  const tone = pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-400' : 'bg-zinc-300';
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-zinc-400">
        <span>{label}</span>
        <span className="font-mono text-zinc-300">
          {format(used)} / {format(max)}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={used}>
        <div className={`h-full ${tone} transition-[width] duration-300`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function BudgetGrid({ usage, budgets }: { usage: Usage; budgets: Budgets }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
      {DIMENSIONS.map((d) => (
        <BudgetMeter key={d.usage} label={d.label} used={usage[d.usage]} max={budgets[d.budget]} format={d.format} />
      ))}
    </div>
  );
}

export function wallClock(startedAt: string | null, endedAt: string | null, maxWallMs: number): string {
  if (!startedAt) return `– / ${(maxWallMs / 1000).toFixed(0)}s`;
  const end = endedAt ? new Date(endedAt).getTime() : Date.now();
  return `${((end - new Date(startedAt).getTime()) / 1000).toFixed(1)}s / ${(maxWallMs / 1000).toFixed(0)}s`;
}

export const card = 'rounded-2xl border border-zinc-800 bg-zinc-900/50';
export const button =
  'inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-medium border transition disabled:opacity-40 disabled:cursor-not-allowed';
export const buttonQuiet = `${button} border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800`;
export const buttonPrimary = `${button} border-zinc-200 bg-zinc-100 text-zinc-950 hover:bg-white`;
export const buttonDanger = `${button} border-rose-800 bg-rose-950 text-rose-200 hover:bg-rose-900`;
export const input = 'w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-500';
