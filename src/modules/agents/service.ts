import { z } from 'zod';
import { newId } from '@/lib/ids';
import { PartialBudgetsSchema, resolveBudgets } from './budgets';
import { killBus } from './enforcer';
import { hashValue } from './hash';
import type { AgentHost } from './host';
import { replayRun, type ReplayReport } from './replay';
import type { AgentRegistry } from './registry';
import type { ControlTowerStore } from './store/types';
import type { AgentRun, ApprovalRecord } from './types';

/**
 * Run lifecycle operations used by the API: create (validated, idempotent),
 * read (owner-scoped), kill, approve, replay. Every read and write is scoped
 * to the owner; another tenant's run is indistinguishable from a missing one.
 */

export const CreateRunSchema = z
  .object({
    agent: z.string().min(1).max(100),
    version: z.string().min(1).max(40).optional(),
    input: z.unknown().optional(),
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
    budgets: PartialBudgetsSchema.optional(),
  })
  .strict();

export type CreateRunRequest = z.infer<typeof CreateRunSchema>;

export class ServiceError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST',
    message: string
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

const MAX_INPUT_BYTES = 256_000;

export class ControlTowerService {
  constructor(
    private readonly deps: {
      store: ControlTowerStore;
      agents: AgentRegistry;
      host: AgentHost;
      /** Called after a run is queued (e.g. to wake a worker). */
      onQueued?: (runId: string) => void;
    }
  ) {}

  get store(): ControlTowerStore {
    return this.deps.store;
  }

  async createRun(
    ownerUserId: string,
    body: unknown,
    options: { idempotencyKey?: string | null; evalRunId?: string; evalCaseId?: string } = {}
  ): Promise<{ run: AgentRun; created: boolean }> {
    const req = CreateRunSchema.parse(body);
    const def = req.version ? this.deps.agents.get(req.agent, req.version) : this.deps.agents.latest(req.agent);
    if (!def) throw new ServiceError('BAD_REQUEST', `Unknown agent ${req.agent}${req.version ? `@${req.version}` : ''}`);
    if (JSON.stringify(req.input ?? null).length > MAX_INPUT_BYTES) throw new ServiceError('BAD_REQUEST', 'Run input is too large');
    const budgets = resolveBudgets(req.budgets, def.defaultBudgets);
    const seed = req.seed ?? 0;
    const input = req.input ?? null;
    const requestHash = hashValue({ agent: def.name, version: def.version, input, seed, budgets });

    const { run, created } = await this.deps.store.createRun({
      id: newId('arun'),
      ownerUserId,
      agentName: def.name,
      agentVersion: def.version,
      idempotencyKey: options.idempotencyKey ?? null,
      requestHash,
      input,
      seed,
      budgets,
      evalRunId: options.evalRunId ?? null,
      evalCaseId: options.evalCaseId ?? null,
    });
    if (!created && run.requestHash !== requestHash) {
      throw new ServiceError('CONFLICT', 'Idempotency key was already used with a different request');
    }
    if (created) {
      await this.deps.store.appendEvent(run.id, 'run_created', { agent: def.name, version: def.version, budgets, seed, requestHash });
      this.deps.onQueued?.(run.id);
    }
    return { run, created };
  }

  async getRun(ownerUserId: string, runId: string): Promise<AgentRun> {
    const run = await this.deps.store.getRun(runId);
    if (!run || run.ownerUserId !== ownerUserId) throw new ServiceError('NOT_FOUND', 'Run not found');
    return run;
  }

  listRuns(ownerUserId: string, limit = 50): Promise<AgentRun[]> {
    return this.deps.store.listRuns({ ownerUserId, limit });
  }

  /** Kill switch (FR-4). The enforcer stops new calls as soon as this commits. */
  async kill(ownerUserId: string, runId: string, by: string): Promise<{ run: AgentRun; killed: boolean }> {
    await this.getRun(ownerUserId, runId);
    const { run, killed } = await this.deps.store.requestKill(runId, 'kill_switch');
    if (killed) {
      killBus.emit(runId);
      await this.deps.store.appendEvent(runId, 'kill_requested', { by });
    }
    return { run: run!, killed };
  }

  async listApprovals(ownerUserId: string, runId: string): Promise<ApprovalRecord[]> {
    await this.getRun(ownerUserId, runId);
    return this.deps.store.listApprovals(runId);
  }

  async decideApproval(
    ownerUserId: string,
    runId: string,
    approvalId: string,
    decision: 'approved' | 'denied',
    by: string
  ): Promise<ApprovalRecord> {
    await this.getRun(ownerUserId, runId);
    const approval = await this.deps.store.getApprovalById(approvalId);
    if (!approval || approval.runId !== runId) throw new ServiceError('NOT_FOUND', 'Approval not found');
    const decided = await this.deps.store.decideApproval(approvalId, decision, by);
    if (!decided) throw new ServiceError('CONFLICT', `Approval already ${approval.status}`);
    return decided;
  }

  async replay(ownerUserId: string, runId: string): Promise<ReplayReport> {
    const run = await this.getRun(ownerUserId, runId);
    if (run.status === 'QUEUED' || run.status === 'RUNNING') throw new ServiceError('CONFLICT', 'Run has not finished');
    return replayRun(runId, { store: this.deps.store, agents: this.deps.agents, host: this.deps.host });
  }
}
