import type { Budgets, ModelResponse, Usage } from '@/modules/agents/types';

export type Capability = 'model' | 'memory:read' | 'memory:write' | `tool:${string}`;

export const PROCESS_STATES = ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'KILLED', 'BUDGET_EXCEEDED', 'TIMED_OUT'] as const;
export type ProcessState = (typeof PROCESS_STATES)[number];
export const TERMINAL_STATES: readonly ProcessState[] = ['SUCCEEDED', 'FAILED', 'KILLED', 'BUDGET_EXCEEDED', 'TIMED_OUT'];
export const isTerminal = (s: ProcessState) => TERMINAL_STATES.includes(s);

export type NucleusErrorCode =
  | 'CAPABILITY_DENIED'
  | 'BUDGET_EXCEEDED'
  | 'KILLED'
  | 'TIMED_OUT'
  | 'TOOL_NOT_FOUND'
  | 'TOOL_FAILED'
  | 'MEMORY_QUOTA'
  | 'INVALID_SPEC';

export class NucleusError extends Error {
  constructor(
    readonly code: NucleusErrorCode,
    message: string,
    readonly dimension?: string
  ) {
    super(message);
    this.name = 'NucleusError';
  }
}

export interface ModelCallRequest {
  purpose: string;
  prompt: string;
  maxOutputTokens?: number;
  context?: unknown;
}

export interface AgentMemory {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): boolean;
  keys(): string[];
}

export interface AgentContext {
  readonly processId: string;
  readonly agent: string;
  readonly input: unknown;
  readonly signal: AbortSignal;
  model(request: ModelCallRequest): Promise<ModelResponse>;
  tool(name: string, args: unknown): Promise<unknown>;
  readonly memory: AgentMemory;
  log(message: string, data?: unknown): void;
  usage(): Usage;
}

export interface AgentSpec {
  name: string;
  version: string;
  /** Capability allowlist. Anything not listed is denied. */
  capabilities: Capability[];
  budgets?: Partial<Budgets>;
  memoryQuota?: { maxKeys?: number; maxBytes?: number };
  run(ctx: AgentContext): Promise<unknown>;
}

export interface NucleusTool {
  name: string;
  costMicroUsd?(args: unknown): number;
  outputBytes?(result: unknown): number;
  execute(args: unknown, signal: AbortSignal): Promise<unknown>;
}

export interface ProcessEvent {
  seq: number;
  at: number;
  type: string;
  data: Record<string, unknown>;
  hash: string;
}

export interface AgentProcess {
  id: string;
  agent: string;
  version: string;
  state: ProcessState;
  priority: number;
  input: unknown;
  budgets: Budgets;
  usage: Usage;
  result: unknown;
  stopReason: string | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  events: ProcessEvent[];
}

export interface Clock {
  now(): number;
}
