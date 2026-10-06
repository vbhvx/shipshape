import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { prisma as defaultPrisma } from '@/lib/db/prisma';
import { eventHash } from '../hash';
import { redactPayload } from '../redaction';
import {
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
import type { EvalCase, EvalRun, EvalSuite, ScorerName } from '../../gauge/types';
import type { ControlTowerStore } from './types';

/**
 * Postgres implementation of the control tower store.
 *
 * Atomicity:
 * - `reserve` is one `UPDATE … WHERE used + delta <= max AND status = 'RUNNING'
 *   AND "leaseOwner" = $worker RETURNING`: the row lock serializes concurrent
 *   reservations and each re-checks the budget after acquiring it.
 * - claims and transitions are compare-and-set `updateMany` calls whose WHERE
 *   includes the expected status (and lease), so only one contender wins.
 * - `appendEvent` locks the run row (`FOR UPDATE`) to allocate the next seq
 *   and chain the hash. The table itself rejects UPDATE/DELETE (trigger).
 * Timestamps are passed through Prisma model calls, never compared with
 * NOW() in SQL (see ARCHITECTURE.md §4 for the timezone bug that rule avoids).
 */

type Row = Prisma.AgentRunGetPayload<object>;

const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

function toRun(row: Row): AgentRun {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    agentName: row.agentName,
    agentVersion: row.agentVersion,
    status: row.status as AgentRunStatus,
    idempotencyKey: row.idempotencyKey,
    requestHash: row.requestHash,
    input: parse(row.input),
    seed: row.seed,
    budgets: {
      maxAttempts: row.maxAttempts,
      maxWallMs: row.maxWallMs,
      maxTokens: row.maxTokens,
      maxCostMicroUsd: row.maxCostMicroUsd,
      maxToolCalls: row.maxToolCalls,
      maxModelCalls: row.maxModelCalls,
      maxOutputBytes: row.maxOutputBytes,
    },
    usage: {
      attempts: row.usedAttempts,
      tokens: row.usedTokens,
      costMicroUsd: row.usedCostMicroUsd,
      toolCalls: row.usedToolCalls,
      modelCalls: row.usedModelCalls,
      outputBytes: row.usedOutputBytes,
    },
    eventSeq: row.eventSeq,
    lastEventHash: row.lastEventHash,
    result: parse(row.result),
    resultHash: row.resultHash,
    decisionsHash: row.decisionsHash,
    stopReason: row.stopReason,
    errorMessage: row.errorMessage,
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: isoOrNull(row.leaseExpiresAt),
    resumeCount: row.resumeCount,
    killRequestedAt: isoOrNull(row.killRequestedAt),
    evalRunId: row.evalRunId,
    evalCaseId: row.evalCaseId,
    createdAt: row.createdAt.toISOString(),
    startedAt: isoOrNull(row.startedAt),
    endedAt: isoOrNull(row.endedAt),
  };
}

const USED_COLUMN: Record<keyof Usage, string> = {
  attempts: 'usedAttempts',
  tokens: 'usedTokens',
  costMicroUsd: 'usedCostMicroUsd',
  toolCalls: 'usedToolCalls',
  modelCalls: 'usedModelCalls',
  outputBytes: 'usedOutputBytes',
};

function deltaValues(delta: UsageDelta): Record<keyof Usage, number> {
  const out = {} as Record<keyof Usage, number>;
  for (const dim of Object.keys(USED_COLUMN) as Array<keyof Usage>) {
    const v = delta[dim] ?? 0;
    if (!Number.isInteger(v) || v < 0) throw new Error(`Invalid usage delta for ${dim}: ${v}`);
    out[dim] = v;
  }
  return out;
}

export class PostgresControlTowerStore implements ControlTowerStore {
  readonly kind = 'postgres' as const;
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  async createRun(input: NewAgentRun) {
    try {
      const row = await this.db.agentRun.create({
        data: {
          id: input.id,
          ownerUserId: input.ownerUserId,
          agentName: input.agentName,
          agentVersion: input.agentVersion,
          idempotencyKey: input.idempotencyKey ?? null,
          requestHash: input.requestHash,
          input: JSON.stringify(input.input ?? null),
          seed: input.seed,
          budgetsJson: JSON.stringify(input.budgets),
          ...input.budgets,
          evalRunId: input.evalRunId ?? null,
          evalCaseId: input.evalCaseId ?? null,
        },
      });
      return { run: toRun(row), created: true };
    } catch (err) {
      if (input.idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.db.agentRun.findUnique({
          where: { ownerUserId_idempotencyKey: { ownerUserId: input.ownerUserId, idempotencyKey: input.idempotencyKey } },
        });
        if (existing) return { run: toRun(existing), created: false };
      }
      throw err;
    }
  }

  async getRun(id: string) {
    const row = await this.db.agentRun.findUnique({ where: { id } });
    return row ? toRun(row) : null;
  }

  async listRuns(filter: { ownerUserId?: string; evalRunId?: string; limit?: number }) {
    const rows = await this.db.agentRun.findMany({
      where: {
        ...(filter.ownerUserId ? { ownerUserId: filter.ownerUserId } : {}),
        ...(filter.evalRunId ? { evalRunId: filter.evalRunId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit ?? 100,
    });
    return rows.map(toRun);
  }

  async claimRun(workerId: string, leaseMs: number, runId?: string) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = await this.db.agentRun.findFirst({
        where: { status: 'QUEUED', ...(runId ? { id: runId } : {}) },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!candidate) return null;
      const now = new Date();
      const { count } = await this.db.agentRun.updateMany({
        where: { id: candidate.id, status: 'QUEUED' },
        data: { status: 'RUNNING', startedAt: now, leaseOwner: workerId, leaseExpiresAt: new Date(now.getTime() + leaseMs) },
      });
      if (count === 1) return this.getRun(candidate.id);
      if (runId) return null;
    }
    return null;
  }

  async claimExpired(workerId: string, leaseMs: number, now: Date, runId?: string) {
    const candidate = await this.db.agentRun.findFirst({
      where: { status: 'RUNNING', leaseExpiresAt: { lt: now }, ...(runId ? { id: runId } : {}) },
      orderBy: { leaseExpiresAt: 'asc' },
    });
    if (!candidate) return null;
    const { count } = await this.db.agentRun.updateMany({
      where: {
        id: candidate.id,
        status: 'RUNNING',
        leaseOwner: candidate.leaseOwner,
        leaseExpiresAt: candidate.leaseExpiresAt,
      },
      data: {
        leaseOwner: workerId,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
        resumeCount: { increment: 1 },
      },
    });
    return count === 1 ? this.getRun(candidate.id) : null;
  }

  async renewLease(runId: string, workerId: string, leaseMs: number) {
    const { count } = await this.db.agentRun.updateMany({
      where: { id: runId, status: 'RUNNING', leaseOwner: workerId },
      data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
    });
    return count === 1;
  }

  async reserve(runId: string, workerId: string, delta: UsageDelta): Promise<ReserveResult> {
    const d = deltaValues(delta);
    // A failed reservation can race with a concurrent release; retry while no dimension is actually short.
    for (let attempt = 0; ; attempt++) {
      const outcome = await this.tryReserve(runId, workerId, d);
      if (outcome !== 'retry' || attempt >= 4) return outcome === 'retry' ? { ok: false, reason: 'budget', dimension: 'toolCalls' } : outcome;
    }
  }

  private async tryReserve(runId: string, workerId: string, d: Record<keyof Usage, number>): Promise<ReserveResult | 'retry'> {
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`
      UPDATE "agent_runs" SET
        "usedAttempts" = "usedAttempts" + ${d.attempts},
        "usedTokens" = "usedTokens" + ${d.tokens},
        "usedCostMicroUsd" = "usedCostMicroUsd" + ${d.costMicroUsd},
        "usedToolCalls" = "usedToolCalls" + ${d.toolCalls},
        "usedModelCalls" = "usedModelCalls" + ${d.modelCalls},
        "usedOutputBytes" = "usedOutputBytes" + ${d.outputBytes}
      WHERE "id" = ${runId}
        AND "status" = 'RUNNING'
        AND "leaseOwner" = ${workerId}
        AND "usedAttempts" + ${d.attempts} <= "maxAttempts"
        AND "usedTokens" + ${d.tokens} <= "maxTokens"
        AND "usedCostMicroUsd" + ${d.costMicroUsd} <= "maxCostMicroUsd"
        AND "usedToolCalls" + ${d.toolCalls} <= "maxToolCalls"
        AND "usedModelCalls" + ${d.modelCalls} <= "maxModelCalls"
        AND "usedOutputBytes" + ${d.outputBytes} <= "maxOutputBytes"
      RETURNING "id"`;
    const run = await this.getRun(runId);
    if (rows.length === 1 && run) return { ok: true, usage: run.usage };
    if (!run) return { ok: false, reason: 'not_found' };
    if (run.status !== 'RUNNING') return { ok: false, reason: 'not_running' };
    if (run.leaseOwner !== workerId) return { ok: false, reason: 'lease_lost' };
    for (const [dim, key] of Object.entries(USAGE_TO_BUDGET) as Array<[keyof Usage, keyof AgentRun['budgets']]>) {
      if (run.usage[dim] + d[dim] > run.budgets[key]) return { ok: false, reason: 'budget', dimension: dim };
    }
    return 'retry';
  }

  async release(runId: string, delta: UsageDelta) {
    const d = deltaValues(delta);
    await this.db.$executeRaw`
      UPDATE "agent_runs" SET
        "usedAttempts" = GREATEST(0, "usedAttempts" - ${d.attempts}),
        "usedTokens" = GREATEST(0, "usedTokens" - ${d.tokens}),
        "usedCostMicroUsd" = GREATEST(0, "usedCostMicroUsd" - ${d.costMicroUsd}),
        "usedToolCalls" = GREATEST(0, "usedToolCalls" - ${d.toolCalls}),
        "usedModelCalls" = GREATEST(0, "usedModelCalls" - ${d.modelCalls}),
        "usedOutputBytes" = GREATEST(0, "usedOutputBytes" - ${d.outputBytes})
      WHERE "id" = ${runId}`;
  }

  async transition(
    runId: string,
    from: AgentRunStatus[],
    to: AgentRunStatus,
    fields: FinishFields = {},
    workerId?: string | null
  ) {
    const terminal = to !== 'RUNNING' && to !== 'QUEUED';
    const { count } = await this.db.agentRun.updateMany({
      where: { id: runId, status: { in: from }, ...(workerId ? { leaseOwner: workerId } : {}) },
      data: {
        status: to,
        ...(fields.result !== undefined ? { result: JSON.stringify(fields.result) } : {}),
        ...(fields.resultHash !== undefined ? { resultHash: fields.resultHash } : {}),
        ...(fields.decisionsHash !== undefined ? { decisionsHash: fields.decisionsHash } : {}),
        ...(fields.stopReason !== undefined ? { stopReason: fields.stopReason } : {}),
        ...(fields.errorMessage !== undefined ? { errorMessage: fields.errorMessage } : {}),
        ...(terminal ? { endedAt: new Date(), leaseOwner: null, leaseExpiresAt: null } : {}),
      },
    });
    return count === 1 ? this.getRun(runId) : null;
  }

  async requestKill(runId: string, reason: string) {
    const now = new Date();
    const { count } = await this.db.agentRun.updateMany({
      where: { id: runId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'KILLED', stopReason: reason, killRequestedAt: now, endedAt: now, leaseOwner: null, leaseExpiresAt: null },
    });
    return { run: await this.getRun(runId), killed: count === 1 };
  }

  async appendEvent(runId: string, type: string, payload: Record<string, unknown>) {
    // JSON round-trip: what is returned is exactly what a later read (or replay) sees.
    const safe = JSON.parse(JSON.stringify(redactPayload(payload))) as Record<string, unknown>;
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ eventSeq: number; lastEventHash: string }>>`
        SELECT "eventSeq", "lastEventHash" FROM "agent_runs" WHERE "id" = ${runId} FOR UPDATE`;
      if (locked.length === 0) throw new Error(`Run ${runId} not found`);
      const seq = locked[0].eventSeq + 1;
      const prevHash = locked[0].lastEventHash;
      const hash = eventHash(prevHash, seq, type, safe);
      const row = await tx.agentRunEvent.create({
        data: { runId, seq, type, payload: JSON.stringify(safe), prevHash, hash },
      });
      await tx.agentRun.update({ where: { id: runId }, data: { eventSeq: seq, lastEventHash: hash } });
      return {
        runId,
        seq,
        type,
        payload: safe,
        prevHash,
        hash,
        createdAt: row.createdAt.toISOString(),
      } satisfies RunEvent;
    });
  }

  async listEvents(runId: string, afterSeq = 0) {
    const rows = await this.db.agentRunEvent.findMany({
      where: { runId, seq: { gt: afterSeq } },
      orderBy: { seq: 'asc' },
    });
    return rows.map((r) => ({
      runId: r.runId,
      seq: r.seq,
      type: r.type,
      payload: JSON.parse(r.payload) as Record<string, unknown>,
      prevHash: r.prevHash,
      hash: r.hash,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async recordToolCall(row: ToolCallRecord) {
    await this.db.agentToolCall.create({
      data: {
        id: row.id,
        runId: row.runId,
        callId: row.callId,
        tool: row.tool,
        argsHash: row.argsHash,
        resultRef: row.resultRef,
        status: row.status,
        durationMs: row.durationMs,
        costMicroUsd: row.costMicroUsd,
      },
    });
  }

  async listToolCalls(runId: string) {
    const rows = await this.db.agentToolCall.findMany({ where: { runId }, orderBy: { callId: 'asc' } });
    return rows.map((r) => ({ ...r, status: r.status as ToolCallRecord['status'], createdAt: r.createdAt.toISOString() }));
  }

  async addArtifact(row: ArtifactRecord) {
    await this.db.agentArtifact.create({
      data: { id: row.id, runId: row.runId, path: row.path, hash: row.hash, sizeBytes: row.sizeBytes, content: row.content },
    });
  }

  async listArtifacts(runId: string) {
    const rows = await this.db.agentArtifact.findMany({ where: { runId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  private toApproval(r: Prisma.AgentApprovalGetPayload<object>): ApprovalRecord {
    return {
      id: r.id,
      runId: r.runId,
      callId: r.callId,
      tool: r.tool,
      argsHash: r.argsHash,
      args: JSON.parse(r.args),
      status: r.status as ApprovalRecord['status'],
      requestedAt: r.requestedAt.toISOString(),
      decidedAt: isoOrNull(r.decidedAt),
      decidedBy: r.decidedBy,
    };
  }

  async createApproval(row: ApprovalRecord) {
    const r = await this.db.agentApproval.upsert({
      where: { runId_callId: { runId: row.runId, callId: row.callId } },
      create: {
        id: row.id,
        runId: row.runId,
        callId: row.callId,
        tool: row.tool,
        argsHash: row.argsHash,
        args: JSON.stringify(redactPayload(row.args)),
        status: 'pending',
      },
      update: {},
    });
    return this.toApproval(r);
  }

  async getApproval(runId: string, callId: number) {
    const r = await this.db.agentApproval.findUnique({ where: { runId_callId: { runId, callId } } });
    return r ? this.toApproval(r) : null;
  }

  async getApprovalById(id: string) {
    const r = await this.db.agentApproval.findUnique({ where: { id } });
    return r ? this.toApproval(r) : null;
  }

  async decideApproval(id: string, decision: 'approved' | 'denied', by: string) {
    const { count } = await this.db.agentApproval.updateMany({
      where: { id, status: 'pending' },
      data: { status: decision, decidedAt: new Date(), decidedBy: by },
    });
    return count === 1 ? this.getApprovalById(id) : null;
  }

  async listApprovals(runId: string) {
    const rows = await this.db.agentApproval.findMany({ where: { runId }, orderBy: { callId: 'asc' } });
    return rows.map((r) => this.toApproval(r));
  }

  private toSuite(r: Prisma.EvalSuiteGetPayload<object>): EvalSuite {
    return {
      id: r.id,
      ownerUserId: r.ownerUserId,
      name: r.name,
      description: r.description,
      agentName: r.agentName,
      budgets: JSON.parse(r.budgetsJson),
      createdAt: r.createdAt.toISOString(),
    };
  }

  async upsertSuite(suite: EvalSuite, cases: EvalCase[]) {
    return this.db.$transaction(async (tx) => {
      const row = await tx.evalSuite.upsert({
        where: { ownerUserId_name: { ownerUserId: suite.ownerUserId, name: suite.name } },
        create: {
          id: suite.id,
          ownerUserId: suite.ownerUserId,
          name: suite.name,
          description: suite.description,
          agentName: suite.agentName,
          budgetsJson: JSON.stringify(suite.budgets),
        },
        update: { description: suite.description, agentName: suite.agentName, budgetsJson: JSON.stringify(suite.budgets) },
      });
      await tx.evalCase.deleteMany({ where: { suiteId: row.id } });
      await tx.evalCase.createMany({
        data: cases.map((c) => ({
          id: c.id,
          suiteId: row.id,
          position: c.position,
          name: c.name,
          input: JSON.stringify(c.input),
          expected: JSON.stringify(c.expected),
          scorer: c.scorer,
          seed: c.seed,
        })),
      });
      return this.toSuite(row);
    });
  }

  async getSuite(id: string) {
    const r = await this.db.evalSuite.findUnique({ where: { id } });
    return r ? this.toSuite(r) : null;
  }

  async listSuites(ownerUserId: string) {
    const rows = await this.db.evalSuite.findMany({ where: { ownerUserId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => this.toSuite(r));
  }

  async listCases(suiteId: string) {
    const rows = await this.db.evalCase.findMany({ where: { suiteId }, orderBy: { position: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      suiteId: r.suiteId,
      position: r.position,
      name: r.name,
      input: JSON.parse(r.input),
      expected: JSON.parse(r.expected),
      scorer: r.scorer as ScorerName,
      seed: r.seed,
    }));
  }

  private toEvalRun(r: Prisma.EvalRunGetPayload<object>): EvalRun {
    return {
      id: r.id,
      suiteId: r.suiteId,
      ownerUserId: r.ownerUserId,
      agentVersion: r.agentVersion,
      status: r.status as EvalRun['status'],
      casesHash: r.casesHash,
      score: r.score,
      details: JSON.parse(r.details),
      createdAt: r.createdAt.toISOString(),
      finishedAt: isoOrNull(r.finishedAt),
    };
  }

  async createEvalRun(run: EvalRun) {
    const r = await this.db.evalRun.create({
      data: {
        id: run.id,
        suiteId: run.suiteId,
        ownerUserId: run.ownerUserId,
        agentVersion: run.agentVersion,
        status: run.status,
        casesHash: run.casesHash,
        score: run.score,
        details: JSON.stringify(run.details),
      },
    });
    return this.toEvalRun(r);
  }

  async updateEvalRun(id: string, fields: Partial<Pick<EvalRun, 'status' | 'score' | 'details' | 'finishedAt'>>) {
    const { count } = await this.db.evalRun.updateMany({
      where: { id },
      data: {
        ...(fields.status ? { status: fields.status } : {}),
        ...(fields.score !== undefined ? { score: fields.score } : {}),
        ...(fields.details ? { details: JSON.stringify(fields.details) } : {}),
        ...(fields.finishedAt ? { finishedAt: new Date(fields.finishedAt) } : {}),
      },
    });
    return count === 1 ? this.getEvalRun(id) : null;
  }

  async getEvalRun(id: string) {
    const r = await this.db.evalRun.findUnique({ where: { id } });
    return r ? this.toEvalRun(r) : null;
  }

  async listEvalRuns(suiteId: string) {
    const rows = await this.db.evalRun.findMany({ where: { suiteId }, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => this.toEvalRun(r));
  }

  async purgeRunsEndedBefore(cutoff: Date) {
    return this.db.$transaction(async (tx) => {
      // The only sanctioned way past the append-only trigger, scoped to this transaction.
      await tx.$executeRawUnsafe(`SET LOCAL agent.retention_purge = 'on'`);
      const { count } = await tx.agentRun.deleteMany({
        where: { endedAt: { lt: cutoff }, status: { in: ['SUCCEEDED', 'FAILED', 'KILLED', 'BUDGET_EXCEEDED'] } },
      });
      return count;
    });
  }
}
