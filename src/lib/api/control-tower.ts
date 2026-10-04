import type { AgentRun, ApprovalRecord, ArtifactRecord, Budgets, RunEvent, ToolCallRecord, Usage } from '@/modules/agents/types';
import type { ReplayReport } from '@/modules/agents/replay';
import type { Span } from '@/modules/gauge/trace';
import type { EvalRun, EvalSuite, ScorerName } from '@/modules/gauge/types';
import type { Comparison } from '@/modules/gauge/harness';
import type { ControlTowerMetrics } from '@/modules/gauge/metrics';
import { apiRequest } from './client';

/** Typed calls for the control tower endpoints (src/app/api/v1/agent-runs, evals, control-tower). */

const enc = encodeURIComponent;

export type PublicRun = Omit<AgentRun, 'leaseOwner' | 'leaseExpiresAt' | 'requestHash'> & { remaining: Usage };

export interface AgentSummary {
  name: string;
  version: string;
  description: string;
  allowedTools: string[];
  approvalRequired: string[];
  defaultBudgets: Budgets;
}

export interface RunDetail {
  run: PublicRun;
  events: RunEvent[];
  approvals: ApprovalRecord[];
  toolCalls: ToolCallRecord[];
  artifacts: Array<Omit<ArtifactRecord, 'content'>>;
  trace: Span[];
}

export interface SuiteListing {
  suite: EvalSuite;
  cases: Array<{ id: string; name: string; scorer: ScorerName; seed: number }>;
  runs: EvalRun[];
  versions: string[];
}

export const controlTowerApi = {
  listRuns: () => apiRequest<{ runs: PublicRun[]; agents: AgentSummary[] }>('/api/v1/agent-runs'),
  createRun: (body: { agent: string; version?: string; input?: unknown; seed?: number; budgets?: Partial<Budgets> }, idempotencyKey: string) =>
    apiRequest<{ run: PublicRun; created: boolean }>('/api/v1/agent-runs', {
      method: 'POST',
      json: body,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  getRun: (id: string) => apiRequest<RunDetail>(`/api/v1/agent-runs/${enc(id)}`),
  kill: (id: string) => apiRequest<{ run: PublicRun }>(`/api/v1/agent-runs/${enc(id)}/kill`, { method: 'POST' }),
  decide: (id: string, approvalId: string, decision: 'approved' | 'denied') =>
    apiRequest<{ approval: ApprovalRecord }>(`/api/v1/agent-runs/${enc(id)}/approve`, { method: 'POST', json: { approvalId, decision } }),
  replay: (id: string) => apiRequest<{ report: ReplayReport }>(`/api/v1/agent-runs/${enc(id)}/replay`, { method: 'POST' }),
  eventsUrl: (id: string) => `/api/v1/agent-runs/${enc(id)}/events`,

  listEvals: () => apiRequest<{ suites: SuiteListing[] }>('/api/v1/evals'),
  runEval: (suiteId: string, agentVersion: string) =>
    apiRequest<{ evalRun: EvalRun }>('/api/v1/evals/run', { method: 'POST', json: { suiteId, agentVersion } }),
  getEval: (id: string) => apiRequest<{ evalRun: EvalRun }>(`/api/v1/evals/${enc(id)}`),
  compare: (a: string, b: string) => apiRequest<{ comparison: Comparison }>(`/api/v1/evals/compare?a=${enc(a)}&b=${enc(b)}`),

  metrics: () =>
    apiRequest<{ metrics: ControlTowerMetrics; evalTrend: Array<{ suite: string; points: Array<{ id: string; agentVersion: string; score: number | null; at: string | null }> }> }>(
      '/api/v1/control-tower/metrics'
    ),
};
