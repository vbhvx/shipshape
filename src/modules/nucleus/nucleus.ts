import { modelCostMicroUsd, resolveBudgets } from '@/modules/agents/budgets';
import { eventHash, utf8Bytes } from '@/modules/agents/hash';
import { inputTokenBound, type AgentModelProvider } from '@/modules/agents/model';
import { redactPayload } from '@/modules/agents/redaction';
import { EMPTY_USAGE, USAGE_TO_BUDGET, type ModelResponse, type Usage } from '@/modules/agents/types';
import { newId } from '@/lib/ids';
import { MemoryStore } from './memory';
import {
  NucleusError,
  isTerminal,
  type AgentContext,
  type AgentProcess,
  type AgentSpec,
  type Capability,
  type Clock,
  type ModelCallRequest,
  type NucleusTool,
  type ProcessState,
} from './types';

export interface NucleusOptions {
  model: AgentModelProvider;
  tools?: NucleusTool[];
  maxConcurrent?: number;
  clock?: Clock;
  memory?: MemoryStore;
}

export interface SpawnOptions {
  input?: unknown;
  priority?: number;
}

export interface ScheduleOptions extends SpawnOptions {
  /** First start time (clock ms). Defaults to now. */
  runAt?: number;
  /** Repeat interval; omit for a one-shot delayed start. */
  everyMs?: number;
  maxRuns?: number;
}

interface Runtime {
  proc: AgentProcess;
  spec: AgentSpec;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  seq: number;
  lastHash: string;
  waiters: Array<(p: AgentProcess) => void>;
  queueSeq: number;
}

interface Schedule {
  id: string;
  spec: AgentSpec;
  opts: ScheduleOptions;
  nextAt: number;
  runs: number;
  lastProcessId: string | null;
  cancelled: boolean;
}

export class Nucleus {
  readonly memory: MemoryStore;
  private readonly clock: Clock;
  private readonly tools = new Map<string, NucleusTool>();
  private readonly procs = new Map<string, Runtime>();
  private queue: Runtime[] = [];
  private running = 0;
  private counter = 0;
  private schedules = new Map<string, Schedule>();
  private interval?: ReturnType<typeof setInterval>;

  constructor(private readonly options: NucleusOptions) {
    this.memory = options.memory ?? new MemoryStore();
    this.clock = options.clock ?? { now: () => Date.now() };
    for (const t of options.tools ?? []) this.tools.set(t.name, t);
  }

  get maxConcurrent(): number {
    return this.options.maxConcurrent ?? 4;
  }

  spawn(spec: AgentSpec, opts: SpawnOptions = {}): AgentProcess {
    this.validateSpec(spec);
    const proc: AgentProcess = {
      id: newId('proc'),
      agent: spec.name,
      version: spec.version,
      state: 'PENDING',
      priority: opts.priority ?? 0,
      input: opts.input ?? null,
      budgets: resolveBudgets(spec.budgets),
      usage: { ...EMPTY_USAGE },
      result: null,
      stopReason: null,
      error: null,
      createdAt: this.clock.now(),
      startedAt: null,
      endedAt: null,
      events: [],
    };
    const rt: Runtime = {
      proc,
      spec,
      controller: new AbortController(),
      seq: 0,
      lastHash: '',
      waiters: [],
      queueSeq: this.counter++,
    };
    this.procs.set(proc.id, rt);
    this.emit(rt, 'spawned', { agent: spec.name, version: spec.version, capabilities: spec.capabilities });
    this.queue.push(rt);
    this.pump();
    return proc;
  }

  get(id: string): AgentProcess | undefined {
    return this.procs.get(id)?.proc;
  }

  list(): AgentProcess[] {
    return [...this.procs.values()].map((r) => r.proc);
  }

  wait(id: string): Promise<AgentProcess> {
    const rt = this.procs.get(id);
    if (!rt) return Promise.reject(new Error(`Unknown process ${id}`));
    if (isTerminal(rt.proc.state)) return Promise.resolve(rt.proc);
    return new Promise((resolve) => rt.waiters.push(resolve));
  }

  kill(id: string, reason = 'kill requested'): boolean {
    const rt = this.procs.get(id);
    if (!rt || isTerminal(rt.proc.state)) return false;
    this.end(rt, 'KILLED', { stopReason: reason });
    return true;
  }

  // ---- scheduling ----

  schedule(spec: AgentSpec, opts: ScheduleOptions = {}): string {
    this.validateSpec(spec);
    if (opts.everyMs !== undefined && opts.everyMs < 1) throw new NucleusError('INVALID_SPEC', 'everyMs must be positive');
    const id = newId('sched');
    this.schedules.set(id, { id, spec, opts, nextAt: opts.runAt ?? this.clock.now(), runs: 0, lastProcessId: null, cancelled: false });
    this.tick();
    return id;
  }

  cancelSchedule(id: string): boolean {
    const s = this.schedules.get(id);
    if (!s) return false;
    s.cancelled = true;
    return this.schedules.delete(id);
  }

  scheduleInfo(id: string): { runs: number; nextAt: number } | undefined {
    const s = this.schedules.get(id);
    return s && { runs: s.runs, nextAt: s.nextAt };
  }

  /** Starts every due schedule. A recurring schedule skips a beat while its previous process is still active. */
  tick(): void {
    const now = this.clock.now();
    for (const s of [...this.schedules.values()]) {
      if (s.cancelled || s.nextAt > now) continue;
      const prev = s.lastProcessId ? this.procs.get(s.lastProcessId)?.proc : undefined;
      const overlapping = prev && !isTerminal(prev.state);
      if (!overlapping) {
        s.lastProcessId = this.spawn(s.spec, s.opts).id;
        s.runs++;
      }
      if (s.opts.everyMs === undefined || (s.opts.maxRuns !== undefined && s.runs >= s.opts.maxRuns)) {
        this.schedules.delete(s.id);
      } else {
        // advance past `now` without bursting to catch up
        const steps = Math.floor((now - s.nextAt) / s.opts.everyMs) + 1;
        s.nextAt += steps * s.opts.everyMs;
      }
    }
  }

  start(intervalMs = 250): void {
    if (this.interval) return;
    this.interval = setInterval(() => this.tick(), intervalMs);
    this.interval.unref?.();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
  }

  // ---- internals ----

  private validateSpec(spec: AgentSpec) {
    if (!spec.name || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(spec.name)) throw new NucleusError('INVALID_SPEC', 'Invalid agent name');
    for (const cap of spec.capabilities) {
      if (!/^(model|memory:read|memory:write|tool:[\w.-]+)$/.test(cap)) throw new NucleusError('INVALID_SPEC', `Unknown capability ${cap}`);
    }
  }

  private pump() {
    while (this.running < this.maxConcurrent && this.queue.length > 0) {
      this.queue.sort((a, b) => b.proc.priority - a.proc.priority || a.queueSeq - b.queueSeq);
      const rt = this.queue.shift()!;
      if (rt.proc.state !== 'PENDING') continue;
      this.running++;
      void this.execute(rt);
    }
  }

  private emit(rt: Runtime, type: string, data: Record<string, unknown> = {}) {
    const clean = redactPayload(data);
    const seq = ++rt.seq;
    const hash = eventHash(rt.lastHash, seq, type, clean);
    rt.lastHash = hash;
    rt.proc.events.push({ seq, at: this.clock.now(), type, data: clean, hash });
  }

  private end(rt: Runtime, state: ProcessState, f: { result?: unknown; stopReason?: string; error?: string } = {}) {
    const p = rt.proc;
    if (isTerminal(p.state)) return;
    const wasRunning = p.state === 'RUNNING';
    p.state = state;
    p.result = f.result ?? null;
    p.stopReason = f.stopReason ?? null;
    p.error = f.error ?? null;
    p.endedAt = this.clock.now();
    if (rt.timer) clearTimeout(rt.timer);
    this.emit(rt, 'ended', { state, stopReason: p.stopReason, error: p.error });
    rt.controller.abort(new NucleusError(state === 'TIMED_OUT' ? 'TIMED_OUT' : state === 'BUDGET_EXCEEDED' ? 'BUDGET_EXCEEDED' : 'KILLED', f.stopReason ?? state));
    if (wasRunning) this.running--;
    for (const w of rt.waiters.splice(0)) w(p);
    this.pump();
  }

  private async execute(rt: Runtime) {
    const p = rt.proc;
    p.state = 'RUNNING';
    p.startedAt = this.clock.now();
    this.emit(rt, 'started');
    rt.timer = setTimeout(() => this.end(rt, 'TIMED_OUT', { stopReason: `wall time ${p.budgets.maxWallMs}ms exceeded` }), p.budgets.maxWallMs);
    const aborted = new Promise<never>((_, reject) => {
      rt.controller.signal.addEventListener('abort', () => reject(rt.controller.signal.reason), { once: true });
    });
    aborted.catch(() => undefined);
    try {
      const run = (async () => rt.spec.run(this.contextFor(rt)))();
      run.catch(() => undefined);
      const result = await Promise.race([run, aborted]);
      this.end(rt, 'SUCCEEDED', { result: redactPayload(result ?? null) });
    } catch (err) {
      if (isTerminal(p.state)) return;
      const e = err as Error;
      if (e instanceof NucleusError && e.code === 'BUDGET_EXCEEDED') this.end(rt, 'BUDGET_EXCEEDED', { stopReason: e.message });
      else this.end(rt, 'FAILED', { error: e.message });
    }
  }

  /** Atomic check-then-apply of a usage delta against the budgets. */
  private reserve(rt: Runtime, delta: Partial<Usage>) {
    const { proc } = rt;
    for (const [dim, amount] of Object.entries(delta) as Array<[keyof Usage, number]>) {
      if (proc.usage[dim] + amount > proc.budgets[USAGE_TO_BUDGET[dim]]) {
        this.emit(rt, 'budget_refused', { dimension: dim, used: proc.usage[dim], requested: amount, limit: proc.budgets[USAGE_TO_BUDGET[dim]] });
        const err = new NucleusError('BUDGET_EXCEEDED', `Budget ${USAGE_TO_BUDGET[dim]} would be exceeded`, dim);
        this.end(rt, 'BUDGET_EXCEEDED', { stopReason: err.message });
        throw err;
      }
    }
    for (const [dim, amount] of Object.entries(delta) as Array<[keyof Usage, number]>) proc.usage[dim] += amount;
  }

  private contextFor(rt: Runtime): AgentContext {
    const { proc, spec } = rt;
    const caps = new Set<Capability>(spec.capabilities);
    const live = () => {
      if (isTerminal(proc.state) || rt.controller.signal.aborted) {
        throw (rt.controller.signal.reason as Error) ?? new NucleusError('KILLED', 'process ended');
      }
    };
    const need = (cap: Capability) => {
      if (!caps.has(cap)) {
        this.emit(rt, 'capability_denied', { capability: cap });
        throw new NucleusError('CAPABILITY_DENIED', `Agent ${spec.name} lacks capability ${cap}`);
      }
    };
    return {
      processId: proc.id,
      agent: spec.name,
      input: proc.input,
      signal: rt.controller.signal,
      memory: this.memory.for(spec.name, spec.memoryQuota, caps.has('memory:read'), caps.has('memory:write')),
      usage: () => ({ ...proc.usage }),
      log: (message, data) => {
        live();
        this.emit(rt, 'log', { message, data });
      },
      model: async (req: ModelCallRequest): Promise<ModelResponse> => {
        live();
        need('model');
        const maxOut = req.maxOutputTokens ?? 1024;
        const bound = inputTokenBound({ ...req, maxOutputTokens: maxOut });
        const { pricing } = this.options.model;
        const reserved: Partial<Usage> = {
          modelCalls: 1,
          tokens: bound + maxOut,
          costMicroUsd: modelCostMicroUsd(pricing, bound, maxOut),
        };
        this.reserve(rt, reserved);
        this.emit(rt, 'model_call', { purpose: req.purpose, promptBytes: utf8Bytes(req.prompt) });
        let res: ModelResponse;
        try {
          res = await this.options.model.generate({ ...req, maxOutputTokens: maxOut }, rt.controller.signal);
        } catch (err) {
          this.refund(rt, reserved, { tokens: 0, costMicroUsd: 0 });
          throw err;
        }
        live();
        this.refund(rt, reserved, {
          tokens: res.usage.inputTokens + res.usage.outputTokens,
          costMicroUsd: modelCostMicroUsd(pricing, res.usage.inputTokens, res.usage.outputTokens),
        });
        this.emit(rt, 'model_result', { tokens: res.usage.inputTokens + res.usage.outputTokens });
        return res;
      },
      tool: async (name, args) => {
        live();
        need(`tool:${name}` as Capability);
        const tool = this.tools.get(name);
        if (!tool) throw new NucleusError('TOOL_NOT_FOUND', `Unknown tool ${name}`);
        this.reserve(rt, { toolCalls: 1, costMicroUsd: tool.costMicroUsd?.(args) ?? 0 });
        this.emit(rt, 'tool_call', { tool: name, args });
        let result: unknown;
        try {
          result = await tool.execute(args, rt.controller.signal);
        } catch (err) {
          live();
          this.emit(rt, 'tool_failed', { tool: name, message: (err as Error).message });
          throw new NucleusError('TOOL_FAILED', `Tool ${name} failed: ${(err as Error).message}`);
        }
        live();
        const bytes = tool.outputBytes?.(result) ?? 0;
        if (bytes) this.reserve(rt, { outputBytes: bytes });
        this.emit(rt, 'tool_result', { tool: name, result });
        return result;
      },
    };
  }

  /** Replaces a worst-case reservation with actual usage (never above the reservation). */
  private refund(rt: Runtime, reserved: Partial<Usage>, actual: Partial<Usage>) {
    for (const dim of Object.keys(actual) as Array<keyof Usage>) {
      const give = (reserved[dim] ?? 0) - Math.min(actual[dim] ?? 0, reserved[dim] ?? 0);
      rt.proc.usage[dim] = Math.max(0, rt.proc.usage[dim] - give);
    }
  }
}
