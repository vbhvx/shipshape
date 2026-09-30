'use client';

import { useState } from 'react';
import { GitCompare, Loader2, Play } from 'lucide-react';
import { controlTowerApi, type SuiteListing } from '@/lib/api/control-tower';
import { describeError } from '@/lib/api/client';
import { formatRelativeTime } from '@/lib/format';
import type { Comparison } from '@/modules/gauge/harness';
import { buttonPrimary, buttonQuiet, card, input } from './shared';

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);

export default function EvalsPanel({ suites, onChanged }: { suites: SuiteListing[]; onChanged(): void }) {
  const [version, setVersion] = useState<Record<string, string>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (s: SuiteListing) => {
    const v = version[s.suite.id] ?? s.versions.at(-1);
    if (!v) return;
    setRunning(s.suite.id);
    setError(null);
    try {
      await controlTowerApi.runEval(s.suite.id, v);
      onChanged();
    } catch (err) {
      setError(describeError(err, 'Could not start the evaluation.'));
    } finally {
      setRunning(null);
    }
  };

  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur.slice(-1), id]));

  const compare = async () => {
    if (selected.length !== 2) return;
    try {
      setComparison((await controlTowerApi.compare(selected[0], selected[1])).comparison);
    } catch (err) {
      setError(describeError(err, 'Could not compare.'));
    }
  };

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {suites.map((s) => (
        <section key={s.suite.id} className={`${card} p-5 space-y-4`} aria-label={`Suite ${s.suite.name}`}>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">{s.suite.name}</h2>
              <p className="text-[11px] text-zinc-500 max-w-xl">{s.suite.description}</p>
              <p className="text-[11px] text-zinc-500 mt-1">
                {s.cases.length} cases with fixed seeds · agent <span className="font-mono">{s.suite.agentName}</span> · scorers {[...new Set(s.cases.map((c) => c.scorer))].join(', ')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select className={`${input} w-28`} aria-label="Agent version" value={version[s.suite.id] ?? s.versions.at(-1) ?? ''} onChange={(e) => setVersion((v) => ({ ...v, [s.suite.id]: e.target.value }))}>
                {s.versions.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <button type="button" className={buttonPrimary} disabled={running === s.suite.id} onClick={() => start(s)}>
                {running === s.suite.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run eval
              </button>
            </div>
          </header>

          {s.runs.length === 0 ? (
            <p className="text-[11px] text-zinc-500">No evaluations yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] text-zinc-500 text-left">
                  <tr>
                    <th className="py-1 pr-2 font-normal">Compare</th>
                    <th className="py-1 pr-2 font-normal">Version</th>
                    <th className="py-1 pr-2 font-normal">Score</th>
                    {s.cases.map((c) => (
                      <th key={c.id} className="py-1 pr-2 font-normal truncate max-w-[8rem]" title={c.name}>
                        {c.name}
                      </th>
                    ))}
                    <th className="py-1 font-normal">When</th>
                  </tr>
                </thead>
                <tbody>
                  {s.runs.map((r) => (
                    <tr key={r.id} className="border-t border-zinc-800">
                      <td className="py-1.5 pr-2">
                        <input type="checkbox" aria-label={`Select eval ${r.id}`} checked={selected.includes(r.id)} onChange={() => toggle(r.id)} disabled={r.status !== 'completed'} />
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-zinc-200">{r.agentVersion}</td>
                      <td className="py-1.5 pr-2 font-mono text-zinc-100">{r.status === 'completed' ? pct(r.score) : r.status}</td>
                      {s.cases.map((c) => {
                        const d = r.details.find((x) => x.caseId === c.id);
                        return (
                          <td key={c.id} className={`py-1.5 pr-2 font-mono ${d ? (d.score >= 1 ? 'text-emerald-300' : d.score > 0 ? 'text-amber-300' : 'text-rose-300') : 'text-zinc-600'}`} title={d?.notes}>
                            {d ? pct(d.score) : '…'}
                          </td>
                        );
                      })}
                      <td className="py-1.5 text-zinc-500">{formatRelativeTime(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" className={buttonQuiet} disabled={selected.length !== 2} onClick={compare}>
            <GitCompare className="w-3.5 h-3.5" /> Compare selected
          </button>
        </section>
      ))}

      {comparison && (
        <section className={`${card} p-5 space-y-3`} aria-label="Comparison">
          <h2 className="text-sm font-semibold text-zinc-100">
            {comparison.a.agentVersion} → {comparison.b.agentVersion}
          </h2>
          {!comparison.comparable ? (
            <p className="text-xs text-amber-300">Not comparable: {comparison.reason}.</p>
          ) : (
            <>
              <p className="text-xs text-zinc-300">
                Score {pct(comparison.a.score)} → {pct(comparison.b.score)} ({comparison.delta! >= 0 ? '+' : ''}
                {Math.round(comparison.delta! * 100)} pts). Improvements: {comparison.improvements.join(', ') || 'none'}. Regressions:{' '}
                <span className={comparison.regressions.length ? 'text-rose-300' : ''}>{comparison.regressions.join(', ') || 'none'}</span>.
              </p>
              <ul className="text-[11px] font-mono space-y-0.5">
                {comparison.cases.map((c) => (
                  <li key={c.caseName} className={c.change === 'improved' ? 'text-emerald-300' : c.change === 'regressed' ? 'text-rose-300' : 'text-zinc-400'}>
                    {c.caseName}: {pct(c.a)} → {pct(c.b)} {c.resultChanged ? '(result changed)' : ''}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
