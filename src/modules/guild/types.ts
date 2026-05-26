import type { ModelResponse } from '@/modules/agents/types';

export const ACTION_TYPES = ['say', 'write', 'approve', 'request_changes', 'finish'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export type GuildAction =
  | { type: 'say'; content: string; to?: string }
  | { type: 'write'; path: string; content: string; to?: string }
  | { type: 'approve'; note?: string }
  | { type: 'request_changes'; notes: string }
  | { type: 'finish'; summary: string };

export interface Turn {
  n: number;
  role: string;
  action: GuildAction;
  status: 'accepted' | 'refused';
  refusal?: string;
}

export interface GuildView {
  role: string;
  turn: number;
  transcript: readonly Turn[];
  files: Array<{ path: string; bytes: number }>;
  read(path: string): string | undefined;
  /** Incremented on every accepted write. */
  workspaceVersion: number;
  remaining: { turns: number; roleTurns: number | null; modelCalls: number; tokens: number };
}

export interface MemberTools {
  model(request: { purpose: string; prompt: string; maxOutputTokens?: number; context?: unknown }): Promise<ModelResponse>;
  signal: AbortSignal;
}

export interface GuildMember {
  role: string;
  allowed: ActionType[];
  act(view: GuildView, tools: MemberTools): Promise<GuildAction> | GuildAction;
}

export interface GuildRules {
  maxTurns: number;
  maxTurnsPerRole?: number | Record<string, number>;
  maxViolations?: number;
  maxStalledTurns?: number;
  /** Speaking order, repeated. Defaults to member order. */
  sequence?: string[];
  /** A finish needs the current workspace version to be approved. */
  requireApproval?: boolean;
  /** An accepted approve ends the run. Default true. */
  endOnApprove?: boolean;
  maxModelCalls?: number;
  maxTokens?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  /** Return a reason to stop after a turn. */
  until?: (transcript: readonly Turn[], files: Record<string, string>) => string | null;
}

export type EndReason =
  | 'approved'
  | 'finished'
  | 'max_turns'
  | 'role_turn_limit'
  | 'violations'
  | 'stalled'
  | 'budget'
  | 'member_error'
  | 'custom'
  | 'aborted';

export interface GuildResult {
  reason: EndReason;
  detail: string | null;
  turns: number;
  transcript: Turn[];
  files: Record<string, string>;
  summary: string | null;
  approved: boolean;
  usage: { modelCalls: number; tokens: number };
}

export const DEFAULT_RULES = {
  maxViolations: 3,
  maxStalledTurns: 4,
  maxModelCalls: 40,
  maxTokens: 200_000,
  maxFiles: 40,
  maxFileBytes: 200_000,
} as const;
