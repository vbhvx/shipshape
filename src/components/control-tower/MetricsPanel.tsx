'use client';

import type { ControlTowerMetrics } from '@/modules/gauge/metrics';
import { card } from './shared';

type Trend = Array<{ suite: string; points: Array<{ id: string; agentVersion: string; score: number | null; at: string | null }> }>;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p className="text-lg font-semibold text-zinc-100 font-mono mt-1">{value}</p>
      {hint && <p className="text-[10px] text-zinc-500 mt-1">{hint}</p>}
    </div>
  );
}

const ms = (n: number | null) => (n === null ? '—' : `${n} ms`);

export default function MetricsPanel({ metrics, trend }: { metrics: ControlTowerMetrics; trend: Trend }) {
  const outcomes = Object.entries(metrics.runsByOutcome).sort((a, b) => b[1] - a[1]);
  const breaches = Object.entries(metrics.budgetBreaches).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...outcomes.map(([, n]) => n));
  return (
    <div className="space-y-6">
      <p className="text-[11px] text-zinc-500">Over your last {metrics.window.runs} runs.</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Kill latency p50 / max" value={`${ms(metrics.killLatencyMs.p50)} / ${ms(metrics.killLatencyMs.max)}`} hint={`${metrics.killLatencyMs.samples} kills · ${metrics.killLatencyMs.meaning}`} />
        <Stat label="Sandbox start p50 / max" value={`${ms(metrics.sandboxStartMs.p50)} / ${ms(metrics.sandboxStartMs.max)}`} hint={metrics.sandboxStartMs.meaning} />
        <Stat label="Spend (simulated pricing)" value={`$${(metrics.spend.costMicroUsd / 1_000_000).toFixed(4)}`} hint={`${metrics.spend.tokens.toLocaleString()} tokens`} />
        <Stat label="Calls" value={`${metrics.spend.modelCalls} / ${metrics.spend.toolCalls}`} hint="model / tool" />
      </div>
      <div className="grid lg:grid-cols-2 gap-6">
        <section className={`${card} p-5 space-y-2`} aria-label="Runs by outcome">
          <h2 className="text-sm font-semibold text-zinc-100">Runs by outcome</h2>
          {outcomes.map(([status, n]) => (
            <div key={status} className="grid grid-cols-[8rem_1fr_2rem] gap-2 items-center text-[11px]">
              <span className="text-zinc-400 font-mono">{status.toLowerCase()}</span>
              <span className="h-2 bg-zinc-800 rounded">
                <span className="block h-full bg-zinc-300 rounded" style={{ width: `${(n / max) * 100}%` }} />
              </span>
              <span className="text-zinc-300 font-mono text-right">{n}</span>
            </div>
          ))}
          <h3 className="text-[11px] uppercase tracking-wide text-zinc-500 pt-3">Budget breaches</h3>
          <p className="text-xs text-zinc-300 font-mono">{breaches.length ? breaches.map(([d, n]) => `${d}: ${n}`).join(' · ') : 'none'}</p>
        </section>
        <section className={`${card} p-5 space-y-2`} aria-label="Eval score trend">
          <h2 className="text-sm font-semibold text-zinc-100">Eval score trend</h2>
          {trend.every((t) => t.points.length === 0) && <p className="text-[11px] text-zinc-500">Run an evaluation to start a trend.</p>}
          {trend.map((t) => (
            <div key={t.suite} className="space-y-1">
              <p className="text-[11px] text-zinc-400">{t.suite}</p>
              <div className="flex items-end gap-1 h-24">
                {t.points.map((p) => (
                  <div key={p.id} className="flex-1 min-w-3 max-w-10 flex flex-col items-center gap-1" title={`${p.agentVersion}: ${Math.round((p.score ?? 0) * 100)}%`}>
                    <div className="w-full bg-zinc-300 rounded-t" style={{ height: `${Math.max(2, (p.score ?? 0) * 80)}px` }} />
                    <span className="text-[9px] text-zinc-500 font-mono">{p.agentVersion}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
