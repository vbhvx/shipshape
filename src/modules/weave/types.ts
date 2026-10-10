import type { AgentSpec } from '@/modules/nucleus';

export type WeaveRunState = 'RUNNING' | 'WAITING_APPROVAL' | 'SUCCEEDED' | 'FAILED' | 'REJECTED' | 'TIMED_OUT' | 'CANCELLED';
export const WEAVE_TERMINAL: readonly WeaveRunState[] = ['SUCCEEDED', 'FAILED', 'REJECTED', 'TIMED_OUT', 'CANCELLED'];
export const isWeaveTerminal = (s: WeaveRunState) => WEAVE_TERMINAL.includes(s);

export type StepState = 'PENDING' | 'RUNNING' | 'WAITING' | 'DONE' | 'FAILED' | 'SKIPPED';

export interface StepContext {
  input: unknown;
  outputs: Record<string, unknown>;
}

export type StepDefinition =
  | { id: string; kind: 'agent'; spec: AgentSpec; input?: (c: StepContext) => unknown; priority?: number }
  | { id: string; kind: 'task'; run: (c: StepContext) => Promise<unknown> | unknown }
  | {
      id: string;
      kind: 'approval';
      prompt: (c: StepContext) => string;
      /** If non-empty, only these identities may decide. */
      approvers?: string[];
      timeoutMs: number;
      onTimeout: 'reject' | 'approve';
    };

export interface WorkflowDefinition {
  name: string;
  version: string;
  steps: StepDefinition[];
}

export interface GateDecision {
  outcome: 'approved' | 'rejected' | 'timed_out_approved' | 'timed_out_rejected';
  by: string;
  at: number;
  reason?: string;
}

export interface StepRecord {
  id: string;
  kind: StepDefinition['kind'];
  state: StepState;
  startedAt: number | null;
  endedAt: number | null;
  output?: unknown;
  error?: string;
  gate?: { prompt: string; approvers: string[]; deadline: number; onTimeout: 'reject' | 'approve'; decision?: GateDecision };
}

export interface HistoryEntry {
  seq: number;
  at: number;
  type: string;
  stepId?: string;
  detail?: Record<string, unknown>;
}

/** Plain JSON: safe to store and restore. */
export interface WeaveRun {
  id: string;
  workflow: string;
  version: string;
  state: WeaveRunState;
  input: unknown;
  outputs: Record<string, unknown>;
  steps: StepRecord[];
  currentIndex: number;
  error: string | null;
  history: HistoryEntry[];
  createdAt: number;
  endedAt: number | null;
}

export type WeaveErrorCode =
  | 'UNKNOWN_RUN'
  | 'UNKNOWN_WORKFLOW'
  | 'NOT_WAITING'
  | 'WRONG_STEP'
  | 'NOT_AUTHORISED'
  | 'ALREADY_DECIDED'
  | 'INVALID_DEFINITION'
  | 'VERSION_MISMATCH';

export class WeaveError extends Error {
  constructor(
    readonly code: WeaveErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'WeaveError';
  }
}
