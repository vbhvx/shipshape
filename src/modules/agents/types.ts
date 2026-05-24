/**
 * Control tower domain types (P4 "Agents with limits").
 *
 * Run state machine: QUEUED → RUNNING → SUCCEEDED | FAILED | KILLED | BUDGET_EXCEEDED.
 * QUEUED may also go straight to KILLED (killed before a worker claimed it).
 * Terminal states are final.
 */

export const AGENT_RUN_STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'KILLED', 'BUDGET_EXCEEDED'] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];
export const TERMINAL_AGENT_STATUSES: readonly AgentRunStatus[] = ['SUCCEEDED', 'FAILED', 'KILLED', 'BUDGET_EXCEEDED'];

export function isTerminalAgentStatus(status: string): boolean {
  return (TERMINAL_AGENT_STATUSES as readonly string[]).includes(status);
}

export interface Budgets {
  maxAttempts: number;
  maxWallMs: number;
  maxTokens: number;
  maxCostMicroUsd: number;
  maxToolCalls: number;
  maxModelCalls: number;
  maxOutputBytes: number;
}

export interface Usage {
  attempts: number;
  tokens: number;
  costMicroUsd: number;
  toolCalls: number;
  modelCalls: number;
  outputBytes: number;
}

export type UsageDelta = Partial<Usage>;
export type BudgetDimension = keyof Usage | 'wallMs';

export const USAGE_TO_BUDGET: Record<keyof Usage, keyof Budgets> = {
  attempts: 'maxAttempts',
  tokens: 'maxTokens',
  costMicroUsd: 'maxCostMicroUsd',
  toolCalls: 'maxToolCalls',
  modelCalls: 'maxModelCalls',
  outputBytes: 'maxOutputBytes',
};

export const EMPTY_USAGE: Usage = { attempts: 0, tokens: 0, costMicroUsd: 0, toolCalls: 0, modelCalls: 0, outputBytes: 0 };

export interface AgentRun {
  id: string;
  ownerUserId: string;
  agentName: string;
  agentVersion: string;
  status: AgentRunStatus;
  idempotencyKey: string | null;
  requestHash: string;
  input: unknown;
  seed: number;
  budgets: Budgets;
  usage: Usage;
  eventSeq: number;
  lastEventHash: string;
  result: unknown;
  resultHash: string | null;
  decisionsHash: string | null;
  stopReason: string | null;
  errorMessage: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  resumeCount: number;
  killRequestedAt: string | null;
  evalRunId: string | null;
  evalCaseId: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface NewAgentRun {
  id: string;
  ownerUserId: string;
  agentName: string;
  agentVersion: string;
  idempotencyKey?: string | null;
  requestHash: string;
  input: unknown;
  seed: number;
  budgets: Budgets;
  evalRunId?: string | null;
  evalCaseId?: string | null;
}

export interface RunEvent {
  runId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
  createdAt: string;
}

export interface ToolCallRecord {
  id: string;
  runId: string;
  callId: number;
  tool: string;
  argsHash: string;
  resultRef: string | null;
  status: 'completed' | 'failed' | 'rejected';
  durationMs: number;
  costMicroUsd: number;
  createdAt?: string;
}

export interface ArtifactRecord {
  id: string;
  runId: string;
  path: string;
  hash: string;
  sizeBytes: number;
  content: string;
  createdAt?: string;
}

export interface ApprovalRecord {
  id: string;
  runId: string;
  callId: number;
  tool: string;
  argsHash: string;
  args: unknown;
  status: 'pending' | 'approved' | 'denied';
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

export type ReserveResult =
  | { ok: true; usage: Usage }
  | { ok: false; reason: 'not_running' | 'lease_lost' | 'not_found' }
  | { ok: false; reason: 'budget'; dimension: keyof Usage };

export interface FinishFields {
  result?: unknown;
  resultHash?: string | null;
  decisionsHash?: string | null;
  stopReason?: string | null;
  errorMessage?: string | null;
}

/** Messages an agent sends to the enforcer. `callId` is assigned by the host in arrival order. */
export type AgentCall =
  | { callId: number; kind: 'model'; request: ModelRequest }
  | { callId: number; kind: 'tool'; name: string; args: unknown }
  | { callId: number; kind: 'attempt' }
  | { callId: number; kind: 'log'; message: string; data?: unknown };

export type AgentReply =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: AgentErrorCode; message: string } };

export type AgentErrorCode =
  | 'KILLED'
  | 'BUDGET_EXCEEDED'
  | 'RUN_NOT_ACTIVE'
  | 'TOOL_NOT_ALLOWED'
  | 'UNKNOWN_TOOL'
  | 'INVALID_ARGS'
  | 'APPROVAL_DENIED'
  | 'TOOL_FAILED'
  | 'TOOL_TIMEOUT'
  | 'MODEL_UNAVAILABLE'
  | 'REPLAY_DIVERGED';

export interface ModelRequest {
  purpose: string;
  prompt: string;
  maxOutputTokens: number;
  /** Structured context the model adapter may use (never secrets). */
  context?: unknown;
}

export interface ModelResponse {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
}
