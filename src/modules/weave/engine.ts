import { newId } from '@/lib/ids';
import { redactPayload } from '@/modules/agents/redaction';
import type { Clock, Nucleus } from '@/modules/nucleus';
import {
  WeaveError,
  isWeaveTerminal,
  type GateDecision,
  type HistoryEntry,
  type StepContext,
  type StepDefinition,
  type StepRecord,
  type WeaveRun,
  type WorkflowDefinition,
} from './types';

export interface WeaveOptions {
  nucleus: Nucleus;
  clock?: Clock;
}

export class Weave {
  private defs = new Map<string, WorkflowDefinition>();
  private runs = new Map<string, WeaveRun>();
  private active = new Set<string>();
  private processOf = new Map<string, string>();
  private waiters = new Map<string, Array<(r: WeaveRun) => void>>();
  private readonly clock: Clock;

  constructor(private readonly options: WeaveOptions) {
    this.clock = options.clock ?? { now: () => Date.now() };
  }

  register(def: WorkflowDefinition): this {
    const ids = new Set<string>();
    if (def.steps.length === 0) throw new WeaveError('INVALID_DEFINITION', 'Workflow has no steps');
    for (const s of def.steps) {
      if (!/^[\w.-]+$/.test(s.id) || ids.has(s.id)) throw new WeaveError('INVALID_DEFINITION', `Bad or duplicate step id ${s.id}`);
      ids.add(s.id);
      if (s.kind === 'approval' && (!(s.timeoutMs > 0) || !Number.isFinite(s.timeoutMs))) {
        throw new WeaveError('INVALID_DEFINITION', `Gate ${s.id} needs a positive timeout`);
      }
    }
    this.defs.set(def.name, def);
    return this;
  }

  start(workflow: string, input: unknown = null): WeaveRun {
    const def = this.defs.get(workflow);
    if (!def) throw new WeaveError('UNKNOWN_WORKFLOW', `Unknown workflow ${workflow}`);
    const run: WeaveRun = {
      id: newId('wf'),
      workflow: def.name,
      version: def.version,
      state: 'RUNNING',
      input,
      outputs: {},
      steps: def.steps.map((s) => ({ id: s.id, kind: s.kind, state: 'PENDING', startedAt: null, endedAt: null })),
      currentIndex: 0,
      error: null,
      history: [],
      createdAt: this.clock.now(),
      endedAt: null,
    };
    this.runs.set(run.id, run);
    this.note(run, 'started');
    void this.advance(run);
    return run;
  }

  get(id: string): WeaveRun | undefined {
    return this.runs.get(id);
  }

  /** Resolves once the run is paused at a gate or finished. */
  settled(id: string): Promise<WeaveRun> {
    const run = this.require(id);
    if (run.state !== 'RUNNING' && !this.active.has(id)) return Promise.resolve(run);
    return new Promise((resolve) => this.waiters.set(id, [...(this.waiters.get(id) ?? []), resolve]));
  }

  approve(runId: string, stepId: string, by: string, reason?: string): WeaveRun {
    return this.decide(runId, stepId, by, 'approved', reason);
  }

  reject(runId: string, stepId: string, by: string, reason?: string): WeaveRun {
    return this.decide(runId, stepId, by, 'rejected', reason);
  }

  cancel(runId: string, by = 'operator'): WeaveRun {
    const run = this.require(runId);
    if (isWeaveTerminal(run.state)) return run;
    const rec = run.steps[run.currentIndex];
    if (rec && (rec.state === 'RUNNING' || rec.state === 'WAITING')) {
      rec.state = 'FAILED';
      rec.error = 'cancelled';
      rec.endedAt = this.clock.now();
    }
    const pid = this.processOf.get(runId);
    if (pid) this.options.nucleus.kill(pid, 'workflow cancelled');
    this.finish(run, 'CANCELLED', `cancelled by ${by}`);
    return run;
  }

  /** Applies gate timeouts. */
  tick(): void {
    const now = this.clock.now();
    for (const run of this.runs.values()) {
      if (run.state !== 'WAITING_APPROVAL') continue;
      const rec = run.steps[run.currentIndex];
      const gate = rec?.gate;
      if (!gate || gate.decision || now < gate.deadline) continue;
      const approved = gate.onTimeout === 'approve';
      this.record(run, rec, { outcome: approved ? 'timed_out_approved' : 'timed_out_rejected', by: 'timeout', at: now, reason: 'gate timed out' });
    }
  }

  snapshot(runId: string): WeaveRun {
    return structuredClone(this.require(runId));
  }

  /** Loads a stored run. A run that was mid-step is resumed from the start of that step. */
  restore(snapshot: WeaveRun): WeaveRun {
    const def = this.defs.get(snapshot.workflow);
    if (!def) throw new WeaveError('UNKNOWN_WORKFLOW', `Unknown workflow ${snapshot.workflow}`);
    if (def.version !== snapshot.version) throw new WeaveError('VERSION_MISMATCH', `Run is ${snapshot.version}, definition is ${def.version}`);
    const run = structuredClone(snapshot);
    const rec = run.steps[run.currentIndex];
    if (run.state === 'RUNNING' && rec && rec.state === 'RUNNING') {
      rec.state = 'PENDING';
      this.note(run, 'resumed', rec.id);
    }
    this.runs.set(run.id, run);
    if (run.state === 'RUNNING') void this.advance(run);
    return run;
  }

  // ---- internals ----

  private require(id: string): WeaveRun {
    const r = this.runs.get(id);
    if (!r) throw new WeaveError('UNKNOWN_RUN', `Unknown run ${id}`);
    return r;
  }

  private note(run: WeaveRun, type: string, stepId?: string, detail?: Record<string, unknown>) {
    const entry: HistoryEntry = { seq: run.history.length + 1, at: this.clock.now(), type, stepId, detail: detail && redactPayload(detail) };
    run.history.push(entry);
  }

  private ctx(run: WeaveRun): StepContext {
    return { input: run.input, outputs: run.outputs };
  }

  private finish(run: WeaveRun, state: WeaveRun['state'], error: string | null = null) {
    if (isWeaveTerminal(run.state)) return;
    run.state = state;
    run.error = error;
    run.endedAt = this.clock.now();
    this.note(run, state.toLowerCase(), undefined, error ? { error } : undefined);
    this.notify(run);
  }

  private notify(run: WeaveRun) {
    if (run.state === 'RUNNING' || this.active.has(run.id)) return;
    for (const w of this.waiters.get(run.id) ?? []) w(run);
    this.waiters.delete(run.id);
  }

  private decide(runId: string, stepId: string, by: string, outcome: 'approved' | 'rejected', reason?: string): WeaveRun {
    const run = this.require(runId);
    const rec = run.steps[run.currentIndex];
    if (run.state !== 'WAITING_APPROVAL' || !rec?.gate) {
      const decided = run.steps.find((s) => s.id === stepId)?.gate?.decision;
      if (decided) throw new WeaveError('ALREADY_DECIDED', `Gate ${stepId} was already decided (${decided.outcome})`);
      throw new WeaveError('NOT_WAITING', `Run ${runId} is not waiting for approval (${run.state})`);
    }
    if (rec.id !== stepId) throw new WeaveError('WRONG_STEP', `Run is waiting at ${rec.id}, not ${stepId}`);
    if (rec.gate.decision) throw new WeaveError('ALREADY_DECIDED', `Gate ${stepId} was already decided`);
    if (rec.gate.approvers.length > 0 && !rec.gate.approvers.includes(by)) {
      this.note(run, 'decision_refused', stepId, { by });
      throw new WeaveError('NOT_AUTHORISED', `${by} may not decide gate ${stepId}`);
    }
    this.record(run, rec, { outcome, by, at: this.clock.now(), reason });
    return run;
  }

  private record(run: WeaveRun, rec: StepRecord, decision: GateDecision) {
    rec.gate!.decision = decision;
    rec.endedAt = decision.at;
    this.note(run, 'gate_decided', rec.id, { outcome: decision.outcome, by: decision.by, reason: decision.reason });
    if (decision.outcome === 'approved' || decision.outcome === 'timed_out_approved') {
      rec.state = 'DONE';
      rec.output = { approved: true, by: decision.by };
      run.outputs[rec.id] = rec.output;
      run.currentIndex++;
      run.state = 'RUNNING';
      void this.advance(run);
    } else {
      rec.state = 'FAILED';
      for (const later of run.steps.slice(run.currentIndex + 1)) later.state = 'SKIPPED';
      this.finish(run, decision.outcome === 'rejected' ? 'REJECTED' : 'TIMED_OUT', decision.reason ?? decision.outcome);
    }
  }

  private async advance(run: WeaveRun) {
    if (this.active.has(run.id)) return;
    this.active.add(run.id);
    try {
      const def = this.defs.get(run.workflow)!;
      while (run.state === 'RUNNING') {
        if (run.currentIndex >= def.steps.length) {
          this.finish(run, 'SUCCEEDED');
          break;
        }
        const step = def.steps[run.currentIndex];
        const rec = run.steps[run.currentIndex];
        if (step.kind === 'approval') {
          this.openGate(run, step, rec);
          break;
        }
        await this.execute(run, step, rec);
      }
    } catch (err) {
      this.finish(run, 'FAILED', (err as Error).message);
    } finally {
      this.active.delete(run.id);
      this.notify(run);
    }
  }

  private openGate(run: WeaveRun, step: Extract<StepDefinition, { kind: 'approval' }>, rec: StepRecord) {
    const now = this.clock.now();
    rec.state = 'WAITING';
    rec.startedAt = now;
    rec.gate = {
      prompt: redactPayload(step.prompt(this.ctx(run))),
      approvers: step.approvers ?? [],
      deadline: now + step.timeoutMs,
      onTimeout: step.onTimeout,
    };
    run.state = 'WAITING_APPROVAL';
    this.note(run, 'gate_opened', step.id, { deadline: rec.gate.deadline });
  }

  private async execute(run: WeaveRun, step: Exclude<StepDefinition, { kind: 'approval' }>, rec: StepRecord) {
    rec.state = 'RUNNING';
    rec.startedAt = this.clock.now();
    this.note(run, 'step_started', step.id);
    let output: unknown;
    let failure: string | null = null;
    try {
      if (step.kind === 'task') {
        output = await step.run(this.ctx(run));
      } else {
        const proc = this.options.nucleus.spawn(step.spec, { input: step.input ? step.input(this.ctx(run)) : run.input, priority: step.priority });
        this.processOf.set(run.id, proc.id);
        const done = await this.options.nucleus.wait(proc.id);
        this.processOf.delete(run.id);
        if (done.state !== 'SUCCEEDED') failure = `agent ${step.spec.name} ended ${done.state}: ${done.stopReason ?? done.error ?? ''}`.trim();
        output = done.result;
      }
    } catch (err) {
      failure = (err as Error).message;
    }
    if (isWeaveTerminal(run.state)) return; // cancelled while the step was running
    rec.endedAt = this.clock.now();
    if (failure) {
      rec.state = 'FAILED';
      rec.error = failure;
      for (const later of run.steps.slice(run.currentIndex + 1)) later.state = 'SKIPPED';
      this.finish(run, 'FAILED', `${step.id}: ${failure}`);
      return;
    }
    rec.state = 'DONE';
    rec.output = redactPayload(output ?? null);
    run.outputs[step.id] = rec.output;
    run.currentIndex++;
    this.note(run, 'step_done', step.id);
  }
}
