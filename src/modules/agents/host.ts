import { resolveLimits, type ExecResult, type Kiln } from '@/modules/kiln';
import { RUNNER_SOURCE } from './runner-source';
import type { AgentContext, AgentDefinition } from './registry';
import type { AgentCall, AgentReply, Budgets, ModelRequest } from './types';

/**
 * Agent hosts start an agent program and turn its requests into `AgentCall`s
 * numbered in arrival order. The worker answers each call (through the
 * enforcer, or from a recording during replay/resume).
 */

export type AgentOutcome =
  | { type: 'result'; value: unknown }
  | { type: 'error'; message: string; code?: string | null }
  | { type: 'crashed'; message: string; exec?: ExecResult };

export interface AgentSession {
  readonly isolation: 'kiln' | 'in-process';
  readonly driver: string | null;
  onCall(cb: (call: AgentCall) => void): void;
  reply(callId: number, reply: AgentReply): void;
  kill(reason: string): void;
  readonly done: Promise<AgentOutcome>;
}

export interface AgentInit {
  runId: string;
  input: unknown;
  seed: number;
  budgets: Budgets;
}

export interface AgentHost {
  start(def: AgentDefinition, init: AgentInit): Promise<AgentSession>;
}

/**
 * Delivers calls to the worker's listener, holding any that arrive before it
 * is attached (an agent can start calling before the worker has finished
 * setting up), so no call is ever dropped.
 */
class CallDispatcher {
  private listener: ((call: AgentCall) => void) | null = null;
  private buffered: AgentCall[] = [];
  emit(call: AgentCall): void {
    if (this.listener) this.listener(call);
    else this.buffered.push(call);
  }
  attach(cb: (call: AgentCall) => void): void {
    if (this.listener) throw new Error('AgentSession.onCall may be attached once');
    this.listener = cb;
    const pending = this.buffered;
    this.buffered = [];
    pending.forEach(cb);
  }
}

/** Wall-clock grace the agent process gets beyond the run budget, so the enforcer (not Kiln) reports the overrun. */
const PROCESS_GRACE_MS = 2_000;

function toCall(callId: number, m: Record<string, unknown>): AgentCall | null {
  switch (m.kind) {
    case 'model':
      return { callId, kind: 'model', request: m.request as ModelRequest };
    case 'tool':
      return typeof m.name === 'string' ? { callId, kind: 'tool', name: m.name, args: m.args } : null;
    case 'attempt':
      return { callId, kind: 'attempt' };
    case 'log':
      return { callId, kind: 'log', message: String(m.message ?? '').slice(0, 2000), data: m.data };
    default:
      return null;
  }
}

/** Runs the agent program inside Kiln (the production host). */
export class SandboxedAgentHost implements AgentHost {
  constructor(private readonly kiln: Kiln) {}

  async start(def: AgentDefinition, init: AgentInit): Promise<AgentSession> {
    if (!def.program) throw new Error(`Agent ${def.name}@${def.version} has no sandboxable program`);
    const proc = await this.kiln.start({
      runId: init.runId,
      label: 'agent',
      files: { 'runner.mjs': RUNNER_SOURCE, 'agent.mjs': def.program },
      entry: 'runner.mjs',
      limits: resolveLimits({
        cpuSeconds: 30,
        memoryMb: 256,
        ...def.sandboxLimits,
        wallTimeMs: init.budgets.maxWallMs + PROCESS_GRACE_MS,
      }),
    });

    const dispatcher = new CallDispatcher();
    const agentIds = new Map<number, number>();
    let callCounter = 0;
    let outcome: AgentOutcome | null = null;

    proc.onStdoutLine((line) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(line);
      } catch {
        return; // not protocol; ignored
      }
      if (m.t === 'call') {
        const callId = ++callCounter;
        agentIds.set(callId, Number(m.id));
        const call = toCall(callId, m);
        if (!call) {
          proc.writeLine(JSON.stringify({ t: 'reply', id: Number(m.id), ok: false, error: { code: 'INVALID_ARGS', message: 'Unknown call kind' } }));
          return;
        }
        dispatcher.emit(call);
      } else if (m.t === 'result' && !outcome) {
        outcome = { type: 'result', value: m.value ?? null };
      } else if (m.t === 'error' && !outcome) {
        outcome = { type: 'error', message: String(m.message ?? 'agent error').slice(0, 2000), code: (m.code as string) ?? null };
      }
    });

    proc.writeLine(JSON.stringify({ t: 'init', input: init.input, seed: init.seed, budgets: init.budgets }));

    const done = proc.done.then<AgentOutcome>((exec) => {
      if (outcome) return outcome;
      return { type: 'crashed', message: exec.killReason ?? `agent process ended (${exec.outcome})`, exec };
    });

    return {
      isolation: 'kiln',
      driver: proc.driver,
      onCall: (cb) => dispatcher.attach(cb),
      reply: (callId, reply) => {
        const id = agentIds.get(callId);
        if (id === undefined) return;
        proc.writeLine(JSON.stringify({ t: 'reply', id, ...reply }));
      },
      kill: (reason) => proc.kill(reason),
      done,
    };
  }
}

/**
 * Runs a trusted, repository-owned agent function in this process with the
 * same ctx contract. Used for platform test agents; it cannot preempt a busy
 * loop, so anything untrusted must use SandboxedAgentHost.
 */
export class InProcessAgentHost implements AgentHost {
  async start(def: AgentDefinition, init: AgentInit): Promise<AgentSession> {
    if (!def.inProcess) throw new Error(`Agent ${def.name}@${def.version} has no in-process implementation`);
    const dispatcher = new CallDispatcher();
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let counter = 0;
    let killed: string | null = null;
    let resolveKilled!: (o: AgentOutcome) => void;
    const killedOutcome = new Promise<AgentOutcome>((r) => (resolveKilled = r));

    const send = (build: (callId: number) => AgentCall) => {
      if (killed) return Promise.reject(Object.assign(new Error('Run was killed'), { code: 'KILLED' }));
      const callId = ++counter;
      const promise = new Promise((resolve, reject) => pending.set(callId, { resolve, reject }));
      queueMicrotask(() => dispatcher.emit(build(callId)));
      return promise;
    };

    let s = init.seed >>> 0 || 1;
    const ctx: AgentContext = {
      input: structuredClone(init.input),
      seed: init.seed,
      budgets: { ...init.budgets },
      random: () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      model: (request) => send((callId) => ({ callId, kind: 'model', request })) as ReturnType<AgentContext['model']>,
      tool: (name, args) => send((callId) => ({ callId, kind: 'tool', name, args })) as ReturnType<AgentContext['tool']>,
      attempt: () => send((callId) => ({ callId, kind: 'attempt' })) as ReturnType<AgentContext['attempt']>,
      log: (message, data) => send((callId) => ({ callId, kind: 'log', message, data })).then(() => undefined),
    };

    const program = Promise.resolve()
      .then(() => def.inProcess!(ctx))
      .then<AgentOutcome, AgentOutcome>(
        (value) => ({ type: 'result', value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }),
        (err) => ({ type: 'error', message: String(err?.message ?? err), code: err?.code ?? null })
      );

    return {
      isolation: 'in-process',
      driver: null,
      onCall: (cb) => dispatcher.attach(cb),
      reply: (callId, reply) => {
        const p = pending.get(callId);
        if (!p) return;
        pending.delete(callId);
        if (reply.ok) p.resolve(reply.value);
        else p.reject(Object.assign(new Error(reply.error.message), { code: reply.error.code }));
      },
      kill: (reason) => {
        if (killed) return;
        killed = reason;
        for (const p of pending.values()) p.reject(Object.assign(new Error('Run was killed'), { code: 'KILLED' }));
        pending.clear();
        resolveKilled({ type: 'crashed', message: `killed: ${reason}` });
      },
      done: Promise.race([program, killedOutcome]),
    };
  }
}

/** Picks the sandbox host for agents with a program, in-process only for trusted test agents. */
export class DefaultAgentHost implements AgentHost {
  private readonly sandboxed: SandboxedAgentHost;
  private readonly inProcess = new InProcessAgentHost();
  constructor(kiln: Kiln) {
    this.sandboxed = new SandboxedAgentHost(kiln);
  }
  start(def: AgentDefinition, init: AgentInit): Promise<AgentSession> {
    return def.program ? this.sandboxed.start(def, init) : this.inProcess.start(def, init);
  }
}
