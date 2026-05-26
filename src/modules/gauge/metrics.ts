import type { ControlTowerStore } from '../agents/store/types';
import type { AgentRun } from '../agents/types';

/**
 * Console metrics (blueprint §12), computed from runs and their event logs
 * over the owner's most recent runs. Each metric states what it measures.
 */
export interface ControlTowerMetrics {
  window: { runs: number; since: string | null };
  runsByOutcome: Record<string, number>;
  budgetBreaches: Record<string, number>;
  killLatencyMs: { samples: number; p50: number | null; max: number | null; meaning: string };
  sandboxStartMs: { samples: number; p50: number | null; max: number | null; meaning: string };
  spend: { tokens: number; costMicroUsd: number; toolCalls: number; modelCalls: number };
}

function stats(values: number[]) {
  if (!values.length) return { samples: 0, p50: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  return { samples: values.length, p50: sorted[Math.floor((sorted.length - 1) / 2)], max: sorted[sorted.length - 1] };
}

export async function computeMetrics(store: ControlTowerStore, ownerUserId: string, limit = 200): Promise<ControlTowerMetrics> {
  const runs: AgentRun[] = await store.listRuns({ ownerUserId, limit });
  const runsByOutcome: Record<string, number> = {};
  const budgetBreaches: Record<string, number> = {};
  const spend = { tokens: 0, costMicroUsd: 0, toolCalls: 0, modelCalls: 0 };
  const killLatency: number[] = [];
  const sandboxStart: number[] = [];

  for (const run of runs) {
    runsByOutcome[run.status] = (runsByOutcome[run.status] ?? 0) + 1;
    if (run.stopReason?.startsWith('budget:')) {
      const dim = run.stopReason.slice('budget:'.length);
      budgetBreaches[dim] = (budgetBreaches[dim] ?? 0) + 1;
    }
    spend.tokens += run.usage.tokens;
    spend.costMicroUsd += run.usage.costMicroUsd;
    spend.toolCalls += run.usage.toolCalls;
    spend.modelCalls += run.usage.modelCalls;
    if (run.status === 'QUEUED') continue;
    const events = await store.listEvents(run.id);
    for (const e of events) {
      if (e.type === 'run_started' && typeof e.payload.sandboxStartMs === 'number') sandboxStart.push(e.payload.sandboxStartMs);
      if (e.type === 'run_finished' && typeof e.payload.agentStopLatencyMs === 'number' && run.status === 'KILLED') {
        killLatency.push(e.payload.agentStopLatencyMs);
      }
    }
  }

  return {
    window: { runs: runs.length, since: runs.length ? runs[runs.length - 1].createdAt : null },
    runsByOutcome,
    budgetBreaches,
    killLatencyMs: { ...stats(killLatency), meaning: 'kill request committed → agent process confirmed stopped' },
    sandboxStartMs: { ...stats(sandboxStart), meaning: 'agent workspace prepared and sandboxed process spawned (excludes Node start-up inside the sandbox)' },
    spend,
  };
}
