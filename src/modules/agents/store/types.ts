import type {
  AgentRun,
  AgentRunStatus,
  ApprovalRecord,
  ArtifactRecord,
  FinishFields,
  NewAgentRun,
  ReserveResult,
  RunEvent,
  ToolCallRecord,
  UsageDelta,
} from '../types';
import type { EvalCase, EvalRun, EvalSuite } from '../../gauge/types';

/**
 * Persistence contract for the control tower. Two implementations satisfy it:
 * `PostgresControlTowerStore` (production; atomicity from single conditional
 * statements and row locks) and `MemoryControlTowerStore` (tests and local
 * development; atomic because each operation runs without yielding).
 *
 * The same contract test suite runs against both.
 */
export interface ControlTowerStore {
  readonly kind: 'postgres' | 'memory';

  /** Inserts a run, or returns the existing one for the same (owner, idempotency key). */
  createRun(run: NewAgentRun): Promise<{ run: AgentRun; created: boolean }>;
  getRun(id: string): Promise<AgentRun | null>;
  listRuns(filter: { ownerUserId?: string; evalRunId?: string; limit?: number }): Promise<AgentRun[]>;

  /** QUEUED → RUNNING for the oldest queued run (or `runId`), taking a lease. */
  claimRun(workerId: string, leaseMs: number, runId?: string): Promise<AgentRun | null>;
  /** Takes over one RUNNING run whose lease expired before `now`; bumps resumeCount. */
  claimExpired(workerId: string, leaseMs: number, now: Date, runId?: string): Promise<AgentRun | null>;
  renewLease(runId: string, workerId: string, leaseMs: number): Promise<boolean>;

  /**
   * Atomically adds `delta` to usage if the run is RUNNING, leased by
   * `workerId`, and every dimension stays within budget. Otherwise changes nothing.
   */
  reserve(runId: string, workerId: string, delta: UsageDelta): Promise<ReserveResult>;
  /** Returns unused reservation (never below zero). */
  release(runId: string, delta: UsageDelta): Promise<void>;

  /** Compare-and-set status change. Returns null when the run was not in `from` (or not leased by `workerId`). */
  transition(
    runId: string,
    from: AgentRunStatus[],
    to: AgentRunStatus,
    fields?: FinishFields,
    workerId?: string | null
  ): Promise<AgentRun | null>;
  /** QUEUED|RUNNING → KILLED with killRequestedAt. Returns the run after the attempt. */
  requestKill(runId: string, reason: string): Promise<{ run: AgentRun | null; killed: boolean }>;

  appendEvent(runId: string, type: string, payload: Record<string, unknown>): Promise<RunEvent>;
  listEvents(runId: string, afterSeq?: number): Promise<RunEvent[]>;

  recordToolCall(row: ToolCallRecord): Promise<void>;
  listToolCalls(runId: string): Promise<ToolCallRecord[]>;
  addArtifact(row: ArtifactRecord): Promise<void>;
  listArtifacts(runId: string): Promise<ArtifactRecord[]>;

  /** Idempotent on (runId, callId). */
  createApproval(row: ApprovalRecord): Promise<ApprovalRecord>;
  getApproval(runId: string, callId: number): Promise<ApprovalRecord | null>;
  getApprovalById(id: string): Promise<ApprovalRecord | null>;
  /** pending → approved|denied, once. */
  decideApproval(id: string, decision: 'approved' | 'denied', by: string): Promise<ApprovalRecord | null>;
  listApprovals(runId: string): Promise<ApprovalRecord[]>;

  upsertSuite(suite: EvalSuite, cases: EvalCase[]): Promise<EvalSuite>;
  getSuite(id: string): Promise<EvalSuite | null>;
  listSuites(ownerUserId: string): Promise<EvalSuite[]>;
  listCases(suiteId: string): Promise<EvalCase[]>;
  createEvalRun(run: EvalRun): Promise<EvalRun>;
  updateEvalRun(id: string, fields: Partial<Pick<EvalRun, 'status' | 'score' | 'details' | 'finishedAt'>>): Promise<EvalRun | null>;
  getEvalRun(id: string): Promise<EvalRun | null>;
  listEvalRuns(suiteId: string): Promise<EvalRun[]>;

  /** Retention: removes terminal runs (and their events) that ended before `cutoff`. */
  purgeRunsEndedBefore(cutoff: Date): Promise<number>;
}
