import { newId } from '@/lib/ids';
import { logger } from '@/lib/observability/logger';
import { SandboxUnavailableError, type Kiln } from '@/modules/kiln';
import { RunEnforcer } from './enforcer';
import type { AgentHost } from './host';
import type { AgentModelProvider } from './model';
import { matchesRecording, planResume, type RecordedCall } from './recording';
import type { AgentRegistry } from './registry';
import type { ControlTowerStore } from './store/types';
import type { ToolRegistry } from './tools';
import type { AgentRun } from './types';

/**
 * Executes queued runs: claim (QUEUED → RUNNING with a lease) → start the
 * agent in its host → answer every call through the enforcer → finish.
 *
 * Crash handling (NFR-2): a worker heartbeats its lease. If it dies, another
 * worker claims the run once the lease expires and resumes it by re-running
 * the agent with recorded replies for calls already answered, then continues
 * live. If a non-idempotent effect was mid-flight, or the run has already
 * been resumed too often, it fails with a reason instead. Never silently.
 */

export interface WorkerDeps {
  store: ControlTowerStore;
  kiln: Kiln;
  model: AgentModelProvider;
  tools: ToolRegistry;
  agents: AgentRegistry;
  host: AgentHost;
  workerId?: string;
  leaseMs?: number;
  killPollMs?: number;
  approvalPollMs?: number;
  modelRetries?: number;
  retryBaseMs?: number;
  maxResumes?: number;
}

export class AgentWorker {
  readonly workerId: string;
  private readonly active = new Map<string, RunEnforcer>();

  constructor(private readonly deps: WorkerDeps) {
    this.workerId = deps.workerId ?? newId('wrk');
  }

  get leaseMs(): number {
    return this.deps.leaseMs ?? 15_000;
  }

  /** Claims and executes the oldest queued run. Returns null when the queue is empty. */
  async runNext(): Promise<AgentRun | null> {
    const run = await this.deps.store.claimRun(this.workerId, this.leaseMs);
    return run ? this.execute(run, false) : null;
  }

  /** Claims and executes one specific queued run. */
  async runById(runId: string): Promise<AgentRun | null> {
    const run = await this.deps.store.claimRun(this.workerId, this.leaseMs, runId);
    return run ? this.execute(run, false) : this.deps.store.getRun(runId);
  }

  async drain(): Promise<number> {
    let n = 0;
    while (await this.runNext()) n++;
    return n;
  }

  /** Takes over one run whose worker stopped heartbeating, and resumes it. */
  async recoverOne(now = new Date(), runId?: string): Promise<AgentRun | null> {
    const run = await this.deps.store.claimExpired(this.workerId, this.leaseMs, now, runId);
    return run ? this.execute(run, true) : null;
  }

  /** Test drill: simulate this worker dying (stops heartbeats, abandons its agents without finishing). */
  crashForDrill(): void {
    for (const enforcer of this.active.values()) enforcer.simulateCrash();
    this.active.clear();
  }

  private async execute(run: AgentRun, resumed: boolean): Promise<AgentRun> {
    const { store } = this.deps;
    const def = this.deps.agents.get(run.agentName, run.agentVersion);
    if (!def) {
      await store.appendEvent(run.id, 'run_failed', { stopReason: 'unknown_agent', message: `${run.agentName}@${run.agentVersion}` });
      await store.transition(run.id, ['RUNNING'], 'FAILED', { stopReason: 'unknown_agent', errorMessage: `Unknown agent ${run.agentName}@${run.agentVersion}` }, this.workerId);
      return (await store.getRun(run.id))!;
    }

    let recorded = new Map<number, RecordedCall>();
    if (resumed) {
      const maxResumes = this.deps.maxResumes ?? 2;
      if (run.resumeCount > maxResumes) {
        await store.appendEvent(run.id, 'run_failed', { stopReason: 'worker_lost', resumeCount: run.resumeCount });
        await store.transition(run.id, ['RUNNING'], 'FAILED', { stopReason: 'worker_lost', errorMessage: `Worker lost ${run.resumeCount} times` }, this.workerId);
        return (await store.getRun(run.id))!;
      }
      const plan = planResume(await store.listEvents(run.id), this.deps.tools);
      if (!plan.safe) {
        await store.appendEvent(run.id, 'run_failed', { stopReason: 'worker_lost_during_effect', message: plan.reason });
        await store.transition(run.id, ['RUNNING'], 'FAILED', { stopReason: 'worker_lost_during_effect', errorMessage: plan.reason }, this.workerId);
        return (await store.getRun(run.id))!;
      }
      recorded = plan.recorded;
      await store.appendEvent(run.id, 'run_resumed', {
        workerId: this.workerId,
        resumeCount: run.resumeCount,
        replayedCalls: recorded.size,
        reexecutedCalls: plan.inFlight.map((c) => c.callId),
      });
    }

    const enforcer = new RunEnforcer(run, {
      store,
      model: this.deps.model,
      tools: this.deps.tools,
      kiln: this.deps.kiln,
      agent: def,
      workerId: this.workerId,
      leaseMs: this.leaseMs,
      killPollMs: this.deps.killPollMs,
      approvalPollMs: this.deps.approvalPollMs,
      modelRetries: this.deps.modelRetries,
      retryBaseMs: this.deps.retryBaseMs,
    });
    this.active.set(run.id, enforcer);

    let session;
    const bootStarted = performance.now();
    try {
      session = await this.deps.host.start(def, { runId: run.id, input: run.input, seed: run.seed, budgets: run.budgets });
    } catch (err) {
      this.active.delete(run.id);
      const reason = err instanceof SandboxUnavailableError ? 'sandbox_unavailable' : 'agent_start_failed';
      await enforcer.fail(reason, String((err as Error).message));
      return (await store.getRun(run.id))!;
    }
    if (!resumed) {
      await store.appendEvent(run.id, 'run_started', {
        agent: def.name,
        version: def.version,
        workerId: this.workerId,
        isolation: session.isolation,
        driver: session.driver,
        sandboxStartMs: Math.round(performance.now() - bootStarted),
      });
    }

    enforcer.onTerminate(() => session.kill('run stopped'));
    enforcer.start();

    session.onCall((call) => {
      void (async () => {
        const rec = recorded.get(call.callId);
        if (rec?.reply) {
          if (!matchesRecording(call, rec)) {
            await enforcer.fail('resume_diverged', `Call ${call.callId} differs from the recorded run`);
            session.reply(call.callId, { ok: false, error: { code: 'REPLAY_DIVERGED', message: 'Resumed agent diverged' } });
            return;
          }
          session.reply(call.callId, rec.reply);
          return;
        }
        session.reply(call.callId, await enforcer.handle(call));
      })().catch((err) => logger.error('agents.call_dispatch_failed', { runId: run.id, err }));
    });

    const outcome = await session.done;
    const stoppedAt = Date.now();
    if (this.active.get(run.id) !== enforcer) {
      // crashForDrill(): this worker "died"; leave the run for recovery.
      return (await store.getRun(run.id))!;
    }
    this.active.delete(run.id);

    if (outcome.type === 'result') {
      await enforcer.succeed(outcome.value);
    } else if (!enforcer.terminated) {
      const stopReason =
        outcome.type === 'error' ? 'agent_error' : outcome.exec ? `sandbox_${outcome.exec.outcome}` : 'agent_crashed';
      await enforcer.fail(stopReason, outcome.message);
    }
    enforcer.dispose();

    // Remove the run's (now empty) sandbox directory; each sandbox already removed its own workspace.
    await this.deps.kiln.removeRun(run.id).catch(() => {});
    const final = (await store.getRun(run.id))!;
    await store.appendEvent(run.id, 'run_finished', {
      status: final.status,
      stopReason: final.stopReason,
      usage: final.usage,
      agentStopLatencyMs: final.killRequestedAt ? stoppedAt - new Date(final.killRequestedAt).getTime() : null,
    });
    return (await store.getRun(run.id))!;
  }
}
