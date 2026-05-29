'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, History, Loader2, OctagonX, ShieldAlert, X } from 'lucide-react';
import { controlTowerApi, type PublicRun, type RunDetail as Detail } from '@/lib/api/control-tower';
import { describeError } from '@/lib/api/client';
import type { ReplayReport } from '@/modules/agents/replay';
import type { RunEvent } from '@/modules/agents/types';
import type { Span } from '@/modules/gauge/trace';
import ErrorState from '@/components/ui/ErrorState';
import { BudgetGrid, StatusBadge, buttonDanger, buttonPrimary, buttonQuiet, card, wallClock } from './shared';

const LIVE = new Set(['QUEUED', 'RUNNING']);

const EVENT_TONE: Record<string, string> = {
  budget_exceeded: 'text-amber-300',
  policy_violation: 'text-rose-300',
  run_failed: 'text-rose-300',
  kill_requested: 'text-rose-300',
  kill_observed: 'text-rose-300',
  approval_requested: 'text-sky-300',
  approval_decided: 'text-sky-300',
  agent_returned: 'text-emerald-300',
};

function summarize(e: RunEvent): string {
  const p = e.payload as Record<string, any>;
  switch (e.type) {
    case 'call_received':
      return `#${p.callId} ${p.kind}${p.name ? ` ${p.name}` : ''}`;
    case 'call_replied':
      return `#${p.callId} ${p.ok ? 'ok' : `error ${p.error?.code}`}${p.value?.untrusted ? ' (untrusted output)' : ''}`;
    case 'model_call_completed':
      return `#${p.callId} ${p.usage?.inputTokens}+${p.usage?.outputTokens} tokens, ${p.durationMs}ms`;
    case 'tool_call_started':
      return `#${p.callId} ${p.tool}`;
    case 'tool_call_completed':
    case 'tool_call_failed':
      return `#${p.callId} ${p.tool} ${p.durationMs}ms${p.code ? ` ${p.code}` : ''}`;
    case 'budget_exceeded':
      return `${p.dimension} budget exhausted`;
    case 'attempt_started':
      return `attempt ${p.attempt}/${p.max}`;
    case 'run_finished':
      return `${p.status}${p.stopReason ? ` (${p.stopReason})` : ''}`;
    default:
      return p.message ?? p.reason ?? p.tool ?? '';
  }
}

function TraceView({ spans }: { spans: Span[] }) {
  const root = spans[0];
  if (!root) return null;
  // Open runs end at the latest recorded span; the view refreshes as events arrive.
  const end = Math.max(root.endMs ?? root.startMs, ...spans.map((s) => s.endMs ?? s.startMs));
  const total = Math.max(1, end - root.startMs);
  return (
    <ol className="space-y-1" aria-label="Trace">
      {spans.slice(1).map((s) => {
        const left = ((s.startMs - root.startMs) / total) * 100;
        const width = Math.max(0.8, (((s.endMs ?? end) - s.startMs) / total) * 100);
        const tone = s.status === 'ok' ? 'bg-zinc-300' : s.status === 'open' ? 'bg-sky-400' : 'bg-rose-400';
        return (
          <li key={s.spanId} className="grid grid-cols-[9rem_1fr] gap-2 items-center text-[11px]">
            <span className="truncate text-zinc-400 font-mono" title={s.name}>
              {s.name}
            </span>
            <span className="relative h-2.5 bg-zinc-900 rounded">
              <span className={`absolute top-0 h-full rounded ${tone}`} style={{ left: `${left}%`, width: `${width}%` }} />
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default function RunDetail({ runId, onRunChange }: { runId: string; onRunChange(run: PublicRun): void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replay, setReplay] = useState<ReplayReport | null>(null);
  const onRunChangeRef = useRef(onRunChange);
  useEffect(() => {
    onRunChangeRef.current = onRunChange;
  }, [onRunChange]);

  const load = useCallback(async () => {
    try {
      const d = await controlTowerApi.getRun(runId);
      setDetail(d);
      setEvents(d.events);
      setError(null);
      onRunChangeRef.current(d.run);
      return d;
    } catch (err) {
      setError(describeError(err, 'Could not load the run.'));
      return null;
    }
  }, [runId]);

  useEffect(() => {
    setDetail(null);
    setReplay(null);
    let source: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    void load().then((d) => {
      if (cancelled || !d || !LIVE.has(d.run.status)) return;
      // Live updates over SSE; approvals and the trace are refreshed with the run frames.
      source = new EventSource(`${controlTowerApi.eventsUrl(runId)}?after=${d.events.at(-1)?.seq ?? 0}`);
      source.addEventListener('event', (msg) => {
        const e = JSON.parse((msg as MessageEvent).data) as RunEvent;
        setEvents((prev) => (prev.some((x) => x.seq === e.seq) ? prev : [...prev, e]));
      });
      source.addEventListener('run', () => void load());
      source.addEventListener('done', () => {
        source?.close();
        void load();
      });
      source.onerror = () => {
        // Fall back to polling if the stream drops (proxies, sleeping laptops).
        source?.close();
        if (!poll) poll = setInterval(async () => {
          const latest = await load();
          if (latest && !LIVE.has(latest.run.status) && poll) clearInterval(poll);
        }, 1500);
      };
    });
    return () => {
      cancelled = true;
      source?.close();
      if (poll) clearInterval(poll);
    };
  }, [runId, load]);

  const act = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(describeError(err, `Could not ${name}.`));
    } finally {
      setBusy(null);
    }
  };

  if (error && !detail) return <ErrorState title="Run unavailable" message={error} onRetry={() => void load()} />;
  if (!detail) {
    return (
      <div className={`${card} p-10 flex justify-center`}>
        <Loader2 className="w-5 h-5 animate-spin text-zinc-500" aria-label="Loading run" />
      </div>
    );
  }

  const { run, approvals, trace, artifacts } = detail;
  const pending = approvals.filter((a) => a.status === 'pending');

  return (
    <section className={`${card} p-5 space-y-5`} aria-label={`Run ${run.id}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">
              {run.agentName}
              <span className="text-zinc-500 font-mono">@{run.agentVersion}</span>
            </h2>
            <StatusBadge status={run.status} />
          </div>
          <p className="text-[11px] text-zinc-500 font-mono mt-1">
            {run.id} · seed {run.seed} · wall {wallClock(run.startedAt, run.endedAt, run.budgets.maxWallMs)}
            {run.resumeCount > 0 ? ` · resumed ${run.resumeCount}×` : ''}
          </p>
          {run.stopReason && run.stopReason !== 'completed' && <p className="text-xs text-amber-300 mt-1">Stopped: {run.stopReason}{run.errorMessage ? ` — ${run.errorMessage}` : ''}</p>}
        </div>
        <div className="flex gap-2">
          {LIVE.has(run.status) && (
            <button type="button" className={buttonDanger} disabled={!!busy} onClick={() => act('kill the run', () => controlTowerApi.kill(run.id))}>
              {busy === 'kill the run' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <OctagonX className="w-3.5 h-3.5" />}
              Kill
            </button>
          )}
          {!LIVE.has(run.status) && (
            <button
              type="button"
              className={buttonQuiet}
              disabled={!!busy}
              onClick={() => act('replay the run', async () => setReplay((await controlTowerApi.replay(run.id)).report))}
            >
              {busy === 'replay the run' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />}
              Replay and verify
            </button>
          )}
        </div>
      </header>

      {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}

      <BudgetGrid usage={run.usage} budgets={run.budgets} />

      {pending.map((a) => (
        <div key={a.id} className="rounded-xl border border-sky-800 bg-sky-950/40 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-sky-300 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-xs text-sky-100">
                Approval needed: <span className="font-mono">{a.tool}</span> (call #{a.callId})
              </p>
              <pre className="text-[11px] text-sky-200/80 font-mono whitespace-pre-wrap break-all mt-1">{JSON.stringify(a.args)}</pre>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" className={buttonPrimary} disabled={!!busy} onClick={() => act('approve', () => controlTowerApi.decide(run.id, a.id, 'approved'))}>
              <Check className="w-3.5 h-3.5" /> Approve
            </button>
            <button type="button" className={buttonQuiet} disabled={!!busy} onClick={() => act('deny', () => controlTowerApi.decide(run.id, a.id, 'denied'))}>
              <X className="w-3.5 h-3.5" /> Deny
            </button>
          </div>
        </div>
      ))}

      {replay && (
        <div className={`rounded-xl border p-3 text-xs ${replay.deterministic ? 'border-emerald-800 bg-emerald-950/40 text-emerald-200' : 'border-rose-800 bg-rose-950/40 text-rose-200'}`} role="status">
          {replay.deterministic ? 'Replay matched' : 'Replay diverged'}: {replay.replayedDecisions}/{replay.recordedDecisions} decisions, event chain {replay.chainValid ? 'intact' : 'BROKEN'}, {replay.liveCallsMade} live calls.
          <span className="block font-mono text-[10px] opacity-70 mt-1">decisions {replay.replayedDecisionsHash.slice(0, 16)}… result {replay.replayedResultHash?.slice(0, 16) ?? '—'}</span>
          {replay.divergence && <span className="block mt-1">At call #{replay.divergence.callId}: {replay.divergence.reason}</span>}
        </div>
      )}

      <div className="grid xl:grid-cols-2 gap-5">
        <div className="space-y-2">
          <h3 className="text-[11px] uppercase tracking-wide text-zinc-500">Trace</h3>
          {trace.length > 1 ? <TraceView spans={trace} /> : <p className="text-[11px] text-zinc-500">No model or tool calls yet.</p>}
          {artifacts.length > 0 && (
            <p className="text-[11px] text-zinc-500">
              Artifacts: {artifacts.map((a) => `${a.path} (${a.sizeBytes} B)`).join(', ')}
            </p>
          )}
          {run.result !== null && run.result !== undefined && (
            <pre className="text-[11px] text-zinc-300 font-mono bg-zinc-950 border border-zinc-800 rounded-lg p-2 max-h-48 overflow-auto">{JSON.stringify(run.result, null, 2)}</pre>
          )}
        </div>
        <div className="space-y-2">
          <h3 className="text-[11px] uppercase tracking-wide text-zinc-500">Event log ({events.length}, append-only)</h3>
          <ol className="max-h-80 overflow-auto font-mono text-[11px] space-y-0.5 bg-zinc-950 border border-zinc-800 rounded-lg p-2">
            {events.map((e) => (
              <li key={e.seq} className="grid grid-cols-[2.5rem_9.5rem_1fr] gap-2">
                <span className="text-zinc-600">{e.seq}</span>
                <span className={EVENT_TONE[e.type] ?? 'text-zinc-400'}>{e.type}</span>
                <span className="text-zinc-300 truncate" title={summarize(e)}>
                  {summarize(e)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
