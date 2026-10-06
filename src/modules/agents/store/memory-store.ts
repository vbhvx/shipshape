import { eventHash } from '../hash';
import { redactPayload } from '../redaction';
import {
  EMPTY_USAGE,
  USAGE_TO_BUDGET,
  type AgentRun,
  type AgentRunStatus,
  type ApprovalRecord,
  type ArtifactRecord,
  type FinishFields,
  type NewAgentRun,
  type ReserveResult,
  type RunEvent,
  type ToolCallRecord,
  type Usage,
  type UsageDelta,
} from '../types';
import type { EvalCase, EvalRun, EvalSuite } from '../../gauge/types';
import type { ControlTowerStore } from './types';

/**
 * In-process store. Every method does its check-and-write without an `await`
 * in between, so on Node's single thread each operation is atomic, which is
 * what the contract requires. Process-local: for tests and single-process
 * local development only (production requires Postgres; see runtime.ts).
 */

const clone = <T>(v: T): T => structuredClone(v);
const iso = (d = new Date()) => d.toISOString();

export class MemoryControlTowerStore implements ControlTowerStore {
  readonly kind = 'memory' as const;
  private runs = new Map<string, AgentRun>();
  private events = new Map<string, RunEvent[]>();
  private toolCalls: ToolCallRecord[] = [];
  private artifacts: ArtifactRecord[] = [];
  private approvals = new Map<string, ApprovalRecord>();
  private suites = new Map<string, EvalSuite>();
  private cases = new Map<string, EvalCase[]>();
  private evalRuns = new Map<string, EvalRun>();

  async createRun(input: NewAgentRun) {
    if (input.idempotencyKey) {
      for (const run of this.runs.values()) {
        if (run.ownerUserId === input.ownerUserId && run.idempotencyKey === input.idempotencyKey) {
          return { run: clone(run), created: false };
        }
      }
    }
    const run: AgentRun = {
      id: input.id,
      ownerUserId: input.ownerUserId,
      agentName: input.agentName,
      agentVersion: input.agentVersion,
      status: 'QUEUED',
      idempotencyKey: input.idempotencyKey ?? null,
      requestHash: input.requestHash,
      input: clone(input.input),
      seed: input.seed,
      budgets: { ...input.budgets },
      usage: { ...EMPTY_USAGE },
      eventSeq: 0,
      lastEventHash: '',
      result: null,
      resultHash: null,
      decisionsHash: null,
      stopReason: null,
      errorMessage: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      resumeCount: 0,
      killRequestedAt: null,
      evalRunId: input.evalRunId ?? null,
      evalCaseId: input.evalCaseId ?? null,
      createdAt: iso(),
      startedAt: null,
      endedAt: null,
    };
    this.runs.set(run.id, run);
    this.events.set(run.id, []);
    return { run: clone(run), created: true };
  }

  async getRun(id: string) {
    const run = this.runs.get(id);
    return run ? clone(run) : null;
  }

  async listRuns(filter: { ownerUserId?: string; evalRunId?: string; limit?: number }) {
    return [...this.runs.values()]
      .filter((r) => !filter.ownerUserId || r.ownerUserId === filter.ownerUserId)
      .filter((r) => !filter.evalRunId || r.evalRunId === filter.evalRunId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, filter.limit ?? 100)
      .map(clone);
  }

  async claimRun(workerId: string, leaseMs: number, runId?: string) {
    const candidates = runId
      ? [this.runs.get(runId)].filter((r): r is AgentRun => !!r)
      : [...this.runs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const run = candidates.find((r) => r.status === 'QUEUED');
    if (!run) return null;
    run.status = 'RUNNING';
    run.startedAt = iso();
    run.leaseOwner = workerId;
    run.leaseExpiresAt = iso(new Date(Date.now() + leaseMs));
    return clone(run);
  }

  async claimExpired(workerId: string, leaseMs: number, now: Date, runId?: string) {
    const run = [...this.runs.values()].find(
      (r) => (!runId || r.id === runId) && r.status === 'RUNNING' && r.leaseExpiresAt !== null && new Date(r.leaseExpiresAt) < now
    );
    if (!run) return null;
    run.leaseOwner = workerId;
    run.leaseExpiresAt = iso(new Date(now.getTime() + leaseMs));
    run.resumeCount += 1;
    return clone(run);
  }

  async renewLease(runId: string, workerId: string, leaseMs: number) {
    const run = this.runs.get(runId);
    if (!run || run.status !== 'RUNNING' || run.leaseOwner !== workerId) return false;
    run.leaseExpiresAt = iso(new Date(Date.now() + leaseMs));
    return true;
  }

  async reserve(runId: string, workerId: string, delta: UsageDelta): Promise<ReserveResult> {
    const run = this.runs.get(runId);
    if (!run) return { ok: false, reason: 'not_found' };
    if (run.status !== 'RUNNING') return { ok: false, reason: 'not_running' };
    if (run.leaseOwner !== workerId) return { ok: false, reason: 'lease_lost' };
    for (const [dim, key] of Object.entries(USAGE_TO_BUDGET) as Array<[keyof Usage, keyof AgentRun['budgets']]>) {
      const add = delta[dim] ?? 0;
      if (add < 0) throw new Error('reserve() takes non-negative deltas');
      if (run.usage[dim] + add > run.budgets[key]) return { ok: false, reason: 'budget', dimension: dim };
    }
    for (const dim of Object.keys(USAGE_TO_BUDGET) as Array<keyof Usage>) {
      run.usage[dim] += delta[dim] ?? 0;
    }
    return { ok: true, usage: { ...run.usage } };
  }

  async release(runId: string, delta: UsageDelta) {
    const run = this.runs.get(runId);
    if (!run) return;
    for (const dim of Object.keys(USAGE_TO_BUDGET) as Array<keyof Usage>) {
      run.usage[dim] = Math.max(0, run.usage[dim] - Math.max(0, delta[dim] ?? 0));
    }
  }

  async transition(
    runId: string,
    from: AgentRunStatus[],
    to: AgentRunStatus,
    fields: FinishFields = {},
    workerId?: string | null
  ) {
    const run = this.runs.get(runId);
    if (!run || !from.includes(run.status)) return null;
    if (workerId && run.leaseOwner !== workerId) return null;
    run.status = to;
    if (fields.result !== undefined) run.result = clone(fields.result);
    if (fields.resultHash !== undefined) run.resultHash = fields.resultHash;
    if (fields.decisionsHash !== undefined) run.decisionsHash = fields.decisionsHash;
    if (fields.stopReason !== undefined) run.stopReason = fields.stopReason;
    if (fields.errorMessage !== undefined) run.errorMessage = fields.errorMessage;
    if (to !== 'RUNNING' && to !== 'QUEUED') {
      run.endedAt = iso();
      run.leaseOwner = null;
      run.leaseExpiresAt = null;
    }
    return clone(run);
  }

  async requestKill(runId: string, reason: string) {
    const run = this.runs.get(runId);
    if (!run) return { run: null, killed: false };
    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') return { run: clone(run), killed: false };
    run.status = 'KILLED';
    run.stopReason = reason;
    run.killRequestedAt = iso();
    run.endedAt = run.killRequestedAt;
    run.leaseOwner = null;
    run.leaseExpiresAt = null;
    return { run: clone(run), killed: true };
  }

  async appendEvent(runId: string, type: string, payload: Record<string, unknown>) {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    // JSON round-trip: what is returned is exactly what a later read (or replay) sees.
    const safe = JSON.parse(JSON.stringify(redactPayload(payload))) as Record<string, unknown>;
    const seq = run.eventSeq + 1;
    const hash = eventHash(run.lastEventHash, seq, type, safe);
    const event: RunEvent = Object.freeze({
      runId,
      seq,
      type,
      payload: clone(safe),
      prevHash: run.lastEventHash,
      hash,
      createdAt: iso(),
    });
    run.eventSeq = seq;
    run.lastEventHash = hash;
    this.events.get(runId)!.push(event);
    return clone(event);
  }

  async listEvents(runId: string, afterSeq = 0) {
    return (this.events.get(runId) ?? []).filter((e) => e.seq > afterSeq).map(clone);
  }

  async recordToolCall(row: ToolCallRecord) {
    this.toolCalls.push({ ...row, createdAt: row.createdAt ?? iso() });
  }
  async listToolCalls(runId: string) {
    return this.toolCalls.filter((t) => t.runId === runId).map(clone);
  }
  async addArtifact(row: ArtifactRecord) {
    this.artifacts.push({ ...row, createdAt: row.createdAt ?? iso() });
  }
  async listArtifacts(runId: string) {
    return this.artifacts.filter((a) => a.runId === runId).map(clone);
  }

  async createApproval(row: ApprovalRecord) {
    for (const a of this.approvals.values()) {
      if (a.runId === row.runId && a.callId === row.callId) return clone(a);
    }
    this.approvals.set(row.id, clone(row));
    return clone(row);
  }
  async getApproval(runId: string, callId: number) {
    for (const a of this.approvals.values()) if (a.runId === runId && a.callId === callId) return clone(a);
    return null;
  }
  async getApprovalById(id: string) {
    const a = this.approvals.get(id);
    return a ? clone(a) : null;
  }
  async decideApproval(id: string, decision: 'approved' | 'denied', by: string) {
    const a = this.approvals.get(id);
    if (!a || a.status !== 'pending') return null;
    a.status = decision;
    a.decidedAt = iso();
    a.decidedBy = by;
    return clone(a);
  }
  async listApprovals(runId: string) {
    return [...this.approvals.values()].filter((a) => a.runId === runId).map(clone);
  }

  async upsertSuite(suite: EvalSuite, cases: EvalCase[]) {
    const existing = [...this.suites.values()].find((s) => s.ownerUserId === suite.ownerUserId && s.name === suite.name);
    const stored = existing ? { ...existing, description: suite.description, agentName: suite.agentName, budgets: suite.budgets } : suite;
    this.suites.set(stored.id, clone(stored));
    this.cases.set(stored.id, cases.map((c) => ({ ...clone(c), suiteId: stored.id })));
    return clone(stored);
  }
  async getSuite(id: string) {
    const s = this.suites.get(id);
    return s ? clone(s) : null;
  }
  async listSuites(ownerUserId: string) {
    return [...this.suites.values()].filter((s) => s.ownerUserId === ownerUserId).map(clone);
  }
  async listCases(suiteId: string) {
    return (this.cases.get(suiteId) ?? []).slice().sort((a, b) => a.position - b.position).map(clone);
  }
  async createEvalRun(run: EvalRun) {
    this.evalRuns.set(run.id, clone(run));
    return clone(run);
  }
  async updateEvalRun(id: string, fields: Partial<Pick<EvalRun, 'status' | 'score' | 'details' | 'finishedAt'>>) {
    const run = this.evalRuns.get(id);
    if (!run) return null;
    Object.assign(run, clone(fields));
    return clone(run);
  }
  async getEvalRun(id: string) {
    const r = this.evalRuns.get(id);
    return r ? clone(r) : null;
  }
  async listEvalRuns(suiteId: string) {
    return [...this.evalRuns.values()]
      .filter((r) => r.suiteId === suiteId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(clone);
  }

  async purgeRunsEndedBefore(cutoff: Date) {
    let removed = 0;
    for (const [id, run] of this.runs) {
      if (run.endedAt && new Date(run.endedAt) < cutoff) {
        this.runs.delete(id);
        this.events.delete(id);
        this.toolCalls = this.toolCalls.filter((t) => t.runId !== id);
        this.artifacts = this.artifacts.filter((a) => a.runId !== id);
        removed++;
      }
    }
    return removed;
  }
}
