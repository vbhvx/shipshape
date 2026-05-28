'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import { ApiClientError, describeError } from '@/lib/api/client';
import { controlTowerApi, type AgentSummary, type PublicRun, type SuiteListing } from '@/lib/api/control-tower';
import type { ControlTowerMetrics } from '@/modules/gauge/metrics';
import ErrorState from '@/components/ui/ErrorState';
import RunsPanel from '@/components/control-tower/RunsPanel';
import RunDetail from '@/components/control-tower/RunDetail';
import EvalsPanel from '@/components/control-tower/EvalsPanel';
import MetricsPanel from '@/components/control-tower/MetricsPanel';
import { buttonQuiet } from '@/components/control-tower/shared';

type Tab = 'runs' | 'evals' | 'metrics';
type Load = 'loading' | 'ready' | 'signed-out' | 'error';

/**
 * Agent control tower: start runs with budgets, watch them live, kill them,
 * approve gated tools, replay and verify, evaluate agent versions and compare.
 */
export default function ControlTowerPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('runs');
  const [status, setStatus] = useState<Load>('loading');
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<PublicRun[]>([]);
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [suites, setSuites] = useState<SuiteListing[]>([]);
  const [metrics, setMetrics] = useState<{ metrics: ControlTowerMetrics; evalTrend: Parameters<typeof MetricsPanel>[0]['trend'] } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const reload = useCallback(async (which: Tab) => {
    try {
      if (which === 'runs') {
        const r = await controlTowerApi.listRuns();
        setRuns(r.runs);
        setAgents(r.agents);
      } else if (which === 'evals') {
        setSuites((await controlTowerApi.listEvals()).suites);
      } else {
        setMetrics(await controlTowerApi.metrics());
      }
      setStatus('ready');
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.isUnauthenticated) {
        setStatus('signed-out');
        return;
      }
      setError(describeError(err, 'Could not load the control tower.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void reload(tab);
  }, [tab, reload]);

  // Evaluations finish in the background; refresh while any is running.
  useEffect(() => {
    if (tab !== 'evals' || !suites.some((s) => s.runs.some((r) => r.status === 'running'))) return;
    const t = setInterval(() => void reload('evals'), 2000);
    return () => clearInterval(t);
  }, [tab, suites, reload]);

  const onRunChange = useCallback((run: PublicRun) => {
    setRuns((cur) => (cur.some((r) => r.id === run.id) ? cur.map((r) => (r.id === run.id ? run : r)) : [run, ...cur]));
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="h-14 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/projects" className="flex items-center gap-1 text-xs text-zinc-400 hover:text-white">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Projects</span>
            </Link>
            <span className="h-4 w-px bg-zinc-800" />
            <h1 className="text-sm font-bold tracking-tight whitespace-nowrap">Control tower</h1>
            <span className="hidden md:inline text-[11px] text-zinc-500">Agents with limits: budgets, kill switch, replay, evals</span>
          </div>
          <nav className="flex items-center gap-0.5 sm:gap-1" aria-label="Sections">
            {(['runs', 'evals', 'metrics'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                aria-current={tab === t ? 'page' : undefined}
                className={`px-2 sm:px-3 py-1.5 rounded-lg text-xs ${tab === t ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'}`}
              >
                {t === 'runs' ? 'Runs' : t === 'metrics' ? 'Metrics' : (
                  <>
                    <span className="sm:hidden">Evals</span>
                    <span className="hidden sm:inline">Evaluations</span>
                  </>
                )}
              </button>
            ))}
            <span className="hidden sm:block ml-2">
              <button type="button" className={buttonQuiet} onClick={() => void reload(tab)} aria-label="Refresh">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </span>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <p className="text-[11px] text-zinc-500">
          Portfolio demo. Agent programs run inside the Kiln sandbox with no network and no credentials; models are Shipshape&apos;s
          deterministic engine (no API key, simulated pricing); &ldquo;publish&rdquo; is simulated.
        </p>
        {status === 'loading' && (
          <div className="flex justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-zinc-500" aria-label="Loading" />
          </div>
        )}
        {status === 'signed-out' && (
          <ErrorState title="Sign in to use the control tower" message="Runs and evaluations belong to your account." onRetry={() => router.push('/sign-in')} retryLabel="Sign in" />
        )}
        {status === 'error' && <ErrorState title="Control tower unavailable" message={error ?? ''} onRetry={() => void reload(tab)} />}
        {status === 'ready' && tab === 'runs' && (
          <div className="space-y-6">
            <RunsPanel
              runs={runs}
              agents={agents}
              selectedId={selected}
              onSelect={setSelected}
              onCreated={(run) => {
                setRuns((cur) => [run, ...cur]);
                setSelected(run.id);
              }}
            />
            {selected && <RunDetail key={selected} runId={selected} onRunChange={onRunChange} />}
          </div>
        )}
        {status === 'ready' && tab === 'evals' && <EvalsPanel suites={suites} onChanged={() => void reload('evals')} />}
        {status === 'ready' && tab === 'metrics' && metrics && <MetricsPanel metrics={metrics.metrics} trend={metrics.evalTrend} />}
      </main>
    </div>
  );
}
