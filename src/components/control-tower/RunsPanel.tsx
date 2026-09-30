'use client';

import { useMemo, useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { controlTowerApi, type AgentSummary, type PublicRun } from '@/lib/api/control-tower';
import { describeError } from '@/lib/api/client';
import { formatRelativeTime } from '@/lib/format';
import type { Budgets } from '@/modules/agents/types';
import { BudgetMeter, DIMENSIONS, StatusBadge, buttonPrimary, card, input } from './shared';

const EXAMPLE_INPUT: Record<string, unknown> = {
  'shipshape-builder': { prompt: 'A task tracker with categories and due dates', name: 'Task Tracker', fault: 'tsx_syntax' },
  'demo-publisher': { notes: 'First demo release' },
  'demo-looper': {},
};

interface Props {
  runs: PublicRun[];
  agents: AgentSummary[];
  selectedId: string | null;
  onSelect(id: string): void;
  onCreated(run: PublicRun): void;
}

export default function RunsPanel({ runs, agents, selectedId, onSelect, onCreated }: Props) {
  const options = useMemo(() => agents.map((a) => `${a.name}@${a.version}`), [agents]);
  const [choice, setChoice] = useState(options[0] ?? '');
  const agent = agents.find((a) => `${a.name}@${a.version}` === choice) ?? agents[0];
  const [inputText, setInputText] = useState(() => JSON.stringify(EXAMPLE_INPUT[agent?.name ?? ''] ?? {}, null, 2));
  const [budgets, setBudgets] = useState<Partial<Budgets>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (value: string) => {
    setChoice(value);
    const next = agents.find((a) => `${a.name}@${a.version}` === value);
    setInputText(JSON.stringify(EXAMPLE_INPUT[next?.name ?? ''] ?? {}, null, 2));
    setBudgets({});
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agent) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(inputText || 'null');
    } catch {
      setError('Input must be valid JSON.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { run } = await controlTowerApi.createRun({ agent: agent.name, version: agent.version, input: parsed, budgets }, crypto.randomUUID());
      onCreated(run);
    } catch (err) {
      setError(describeError(err, 'Could not start the run.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-[22rem_1fr] gap-6">
      <form onSubmit={submit} className={`${card} p-4 space-y-4 h-fit`} aria-label="Start a run">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Start a run</h2>
          <p className="text-[11px] text-zinc-500 mt-0.5">Budgets are enforced outside the agent; leave a field blank for the agent default.</p>
        </div>
        <label className="block space-y-1">
          <span className="text-[11px] text-zinc-400">Agent</span>
          <select className={input} value={choice} onChange={(e) => pick(e.target.value)}>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          {agent && <span className="block text-[11px] text-zinc-500">{agent.description}</span>}
        </label>
        <label className="block space-y-1">
          <span className="text-[11px] text-zinc-400">Input (JSON)</span>
          <textarea className={`${input} font-mono h-28`} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} />
        </label>
        {agent && (
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="text-[11px] text-zinc-400 mb-1">Budgets</legend>
            {(['maxModelCalls', 'maxToolCalls', 'maxAttempts', 'maxTokens', 'maxWallMs', 'maxCostMicroUsd'] as const).map((key) => (
              <label key={key} className="space-y-0.5">
                <span className="text-[10px] text-zinc-500 font-mono">{key}</span>
                <input
                  className={input}
                  type="number"
                  min={1}
                  placeholder={String(agent.defaultBudgets[key])}
                  value={budgets[key] ?? ''}
                  onChange={(e) =>
                    setBudgets((b) => {
                      const next = { ...b };
                      if (e.target.value === '') delete next[key];
                      else next[key] = Number(e.target.value);
                      return next;
                    })
                  }
                />
              </label>
            ))}
          </fieldset>
        )}
        {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
        <button type="submit" className={buttonPrimary} disabled={submitting || !agent}>
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          Start run
        </button>
      </form>

      <section className={`${card} overflow-hidden`} aria-label="Runs">
        {runs.length === 0 ? (
          <p className="p-8 text-center text-xs text-zinc-500">No runs yet. Start one to see its budgets and events here.</p>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {runs.map((run) => {
              const worst = DIMENSIONS.map((d) => ({ d, pct: run.budgets[d.budget] ? run.usage[d.usage] / run.budgets[d.budget] : 0 })).sort((a, b) => b.pct - a.pct)[0];
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(run.id)}
                    className={`w-full text-left px-4 py-3 grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_10rem_auto] gap-3 items-center hover:bg-zinc-900 ${selectedId === run.id ? 'bg-zinc-900' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-zinc-100 font-medium truncate">
                        {run.agentName}
                        <span className="text-zinc-500 font-mono">@{run.agentVersion}</span>
                      </div>
                      <div className="text-[11px] text-zinc-500 font-mono truncate">
                        {run.id} · {formatRelativeTime(run.createdAt)}
                        {run.stopReason && run.stopReason !== 'completed' ? ` · ${run.stopReason}` : ''}
                      </div>
                    </div>
                    <div className="hidden sm:block">
                      {worst && <BudgetMeter label={worst.d.label} used={run.usage[worst.d.usage]} max={run.budgets[worst.d.budget]} format={worst.d.format} />}
                    </div>
                    <StatusBadge status={run.status} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
