import { EventEmitter } from 'events';
import { z } from 'zod';
import { newId } from '@/lib/ids';
import { logger } from '@/lib/observability/logger';
import type { Kiln } from '@/modules/kiln';
import { modelCostMicroUsd } from './budgets';
import { canonicalJson, decisionKey, decisionsHash, hashValue, utf8Bytes } from './hash';
import { abortableSleep, inputTokenBound, ModelUnavailableError, type AgentModelProvider } from './model';
import { redactPayload, redactString } from './redaction';
import type { AgentDefinition } from './registry';
import type { ControlTowerStore } from './store/types';
import type { ToolRegistry } from './tools';
import type {
  AgentCall,
  AgentErrorCode,
  AgentReply,
  AgentRun,
  BudgetDimension,
  RunEvent,
  UsageDelta,
} from './types';

/**
 * The budget enforcer (blueprint §4): a per-run proxy that every model call,
 * tool call and attempt passes through. It lives in the worker, outside the
 * agent's process; the agent only sends requests over a pipe.
 *
 * For each call: record the request → check kill/permissions/approval →
 * reserve budget atomically in the store (which also re-checks that the run
 * is still RUNNING and leased by this worker) → perform the effect → record
 * the result → reply. Nothing reaches a provider or a tool without a
 * successful reservation, so a kill committed in the database stops new
 * calls even before this worker's poll notices it (INV-1, INV-4, INV-5).
 */

/** In-process fast path for kills issued by the same server process. */
export const killBus = new EventEmitter();
killBus.setMaxListeners(0);

export interface EnforcerOptions {
  store: ControlTowerStore;
  model: AgentModelProvider;
  tools: ToolRegistry;
  kiln: Kiln;
  agent: AgentDefinition;
  workerId: string;
  leaseMs: number;
  killPollMs?: number;
  approvalPollMs?: number;
  modelRetries?: number;
  retryBaseMs?: number;
  maxOutputTokensPerCall?: number;
}

const ModelRequestSchema = z
  .object({
    purpose: z.string().min(1).max(64),
    prompt: z.string().max(2_000_000),
    maxOutputTokens: z.number().int().min(1).max(200_000),
    context: z.unknown().optional(),
  })
  .strict();

const PROMPT_LOG_LIMIT = 16_384;

function reject(code: AgentErrorCode, message: string): AgentReply {
  return { ok: false, error: { code, message } };
}

export function requestOf(call: AgentCall): unknown {
  switch (call.kind) {
    case 'model':
      return call.request;
    case 'tool':
      return { name: call.name, args: call.args };
    case 'attempt':
      return {};
    case 'log':
      return { message: call.message, data: call.data ?? null };
  }
}

export function callName(call: AgentCall): string | undefined {
  return call.kind === 'tool' ? call.name : call.kind === 'model' ? call.request?.purpose : undefined;
}

/** Decisions recorded in a run's log, in call order (first record per call wins). */
export function decisionsFromEvents(events: RunEvent[]): string[] {
  const seen = new Map<number, string>();
  for (const e of events) {
    if (e.type !== 'call_received') continue;
    const callId = Number(e.payload.callId);
    if (!seen.has(callId)) {
      seen.set(callId, decisionKey({ kind: String(e.payload.kind), name: e.payload.name as string | undefined, requestHash: String(e.payload.requestHash) }));
    }
  }
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, k]) => k);
}

export class RunEnforcer {
  private terminatedReason: string | null = null;
  /** Set by the crash drill: behave like a dead process and write nothing more. */
  private dead = false;
  private readonly abort = new AbortController();
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private wallTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly startedAtMs: number;
  private terminateListeners: Array<(reason: string) => void> = [];
  private readonly onKillBus = () => void this.checkExternalStop();

  constructor(
    private readonly run: AgentRun,
    private readonly opts: EnforcerOptions
  ) {
    this.startedAtMs = run.startedAt ? new Date(run.startedAt).getTime() : Date.now();
  }

  get terminated(): string | null {
    return this.terminatedReason;
  }

  get signal(): AbortSignal {
    return this.abort.signal;
  }

  onTerminate(cb: (reason: string) => void): void {
    this.terminateListeners.push(cb);
  }

  remainingWallMs(): number {
    return this.run.budgets.maxWallMs - (Date.now() - this.startedAtMs);
  }

  start(): void {
    const remaining = this.remainingWallMs();
    if (remaining <= 0) {
      void this.exceed('wallMs', null);
      return;
    }
    this.wallTimer = setTimeout(() => void this.exceed('wallMs', null), remaining);
    this.timers.push(setInterval(() => void this.checkExternalStop(), this.opts.killPollMs ?? 200));
    this.timers.push(
      setInterval(async () => {
        const ok = await this.opts.store.renewLease(this.run.id, this.opts.workerId, this.opts.leaseMs).catch(() => false);
        if (!ok) await this.checkExternalStop();
      }, Math.max(50, Math.floor(this.opts.leaseMs / 3)))
    );
    killBus.on(this.run.id, this.onKillBus);
  }

  dispose(): void {
    if (this.wallTimer) clearTimeout(this.wallTimer);
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    killBus.off(this.run.id, this.onKillBus);
  }

  /** Stops everything this run is doing: in-flight calls abort, the agent process is killed. */
  terminate(reason: string): void {
    if (this.terminatedReason) return;
    this.terminatedReason = reason;
    this.abort.abort(new Error(`run terminated: ${reason}`));
    this.dispose();
    for (const cb of this.terminateListeners) {
      try {
        cb(reason);
      } catch (err) {
        logger.error('agents.terminate_listener_failed', { runId: this.run.id, err });
      }
    }
  }

  private async event(type: string, payload: Record<string, unknown>): Promise<void> {
    if (this.dead) return;
    await this.opts.store.appendEvent(this.run.id, type, payload);
  }

  /** Kill-worker drill: stop heartbeating and writing, as if the process died. */
  simulateCrash(): void {
    this.dead = true;
    this.terminate('worker_crashed');
  }

  /** Polls the store: a kill or a lost lease ends this run here. */
  async checkExternalStop(): Promise<void> {
    if (this.terminatedReason) return;
    const current = await this.opts.store.getRun(this.run.id).catch(() => null);
    if (!current) return;
    if (current.status === 'RUNNING' && current.leaseOwner === this.opts.workerId) return;
    if (this.terminatedReason) return;
    const reason = current.status === 'KILLED' ? 'killed' : current.status === 'RUNNING' ? 'lease_lost' : `stopped:${current.status}`;
    this.terminate(reason);
    const latencyMs = current.killRequestedAt ? Date.now() - new Date(current.killRequestedAt).getTime() : null;
    await this.event('kill_observed', { reason, status: current.status, observeLatencyMs: latencyMs }).catch(() => {});
  }

  private terminatedReply(): AgentReply {
    const reason = this.terminatedReason ?? 'stopped';
    if (reason.startsWith('budget:')) return reject('BUDGET_EXCEEDED', `Run stopped: ${reason}`);
    if (reason === 'killed') return reject('KILLED', 'Run was killed');
    return reject('RUN_NOT_ACTIVE', `Run is no longer active (${reason})`);
  }

  /** Marks the run BUDGET_EXCEEDED for `dimension` and stops it. */
  async exceed(dimension: BudgetDimension, callId: number | null): Promise<void> {
    if (this.terminatedReason) return;
    const stopReason = `budget:${dimension}`;
    const current = await this.opts.store.getRun(this.run.id);
    await this.event('budget_exceeded', { dimension, callId, usage: current?.usage ?? null, budgets: this.run.budgets });
    const moved = await this.opts.store.transition(
      this.run.id,
      ['RUNNING'],
      'BUDGET_EXCEEDED',
      { stopReason, errorMessage: `${dimension} budget exhausted` },
      this.opts.workerId
    );
    this.terminate(moved ? stopReason : 'lease_lost');
  }

  /** Ends the run as FAILED (agent error, sandbox limit, provider outage). */
  async fail(stopReason: string, message: string): Promise<void> {
    if (this.terminatedReason) return;
    await this.event('run_failed', { stopReason, message: redactString(message).slice(0, 2000) });
    await this.opts.store.transition(this.run.id, ['RUNNING'], 'FAILED', { stopReason, errorMessage: redactString(message).slice(0, 2000) }, this.opts.workerId);
    this.terminate(stopReason);
  }

  /** Accepts the agent's final result: charges its size, hashes it, and completes the run. */
  async succeed(value: unknown): Promise<void> {
    if (this.terminatedReason) return;
    const resultHash = hashValue(value);
    const bytes = utf8Bytes(canonicalJson(value ?? null));
    const blocked = await this.reserve(null, { outputBytes: bytes });
    if (blocked) return;
    const events = await this.opts.store.listEvents(this.run.id);
    const dHash = decisionsHash(decisionsFromEvents(events), resultHash);
    await this.event('agent_returned', { resultHash, decisionsHash: dHash, outputBytes: bytes });
    const done = await this.opts.store.transition(
      this.run.id,
      ['RUNNING'],
      'SUCCEEDED',
      { result: redactPayload(value), resultHash, decisionsHash: dHash, stopReason: 'completed' },
      this.opts.workerId
    );
    this.terminate(done ? 'completed' : 'lease_lost');
  }

  /**
   * Reserves budget. Returns null when admitted, or the reply to send when
   * not (budget exhausted, killed, lease lost). A budget refusal ends the run.
   */
  private async reserve(callId: number | null, delta: UsageDelta): Promise<AgentReply | null> {
    if (this.terminatedReason) return this.terminatedReply();
    if (this.remainingWallMs() <= 0) {
      await this.exceed('wallMs', callId);
      return this.terminatedReply();
    }
    const r = await this.opts.store.reserve(this.run.id, this.opts.workerId, delta);
    if (r.ok) {
      if (this.terminatedReason) {
        await this.opts.store.release(this.run.id, delta);
        return this.terminatedReply();
      }
      return null;
    }
    if (r.reason === 'budget') {
      await this.exceed(r.dimension, callId);
      return this.terminatedReply();
    }
    await this.checkExternalStop();
    if (!this.terminatedReason) this.terminate(r.reason);
    return this.terminatedReply();
  }

  /** The single entry point for everything an agent asks for. */
  async handle(call: AgentCall): Promise<AgentReply> {
    const request = requestOf(call);
    const requestHash = hashValue(request);
    await this.event('call_received', {
      callId: call.callId,
      kind: call.kind,
      name: callName(call) ?? null,
      requestHash,
      request: summarizeRequest(call),
    });
    let reply: AgentReply;
    try {
      if (this.terminatedReason) reply = this.terminatedReply();
      else if (call.kind === 'model') reply = await this.handleModel(call.callId, call.request);
      else if (call.kind === 'tool') reply = await this.handleTool(call.callId, call.name, call.args);
      else if (call.kind === 'attempt') reply = await this.handleAttempt(call.callId);
      else reply = { ok: true, value: null };
    } catch (err) {
      logger.error('agents.enforcer_error', { runId: this.run.id, callId: call.callId, err });
      reply = this.terminatedReason ? this.terminatedReply() : reject('TOOL_FAILED', 'Internal enforcer error');
    }
    // The agent receives exactly what was recorded (after redaction), so a replay
    // that serves recorded replies reproduces what the agent actually saw.
    if (this.dead) return reply;
    try {
      const recorded = await this.opts.store.appendEvent(this.run.id, 'call_replied', {
        callId: call.callId,
        ...(reply.ok ? { ok: true, value: reply.value } : { ok: false, error: reply.error }),
      });
      return replyFromPayload(recorded.payload);
    } catch (err) {
      // An unrecorded result is never delivered (INV-5).
      logger.error('agents.reply_event_failed', { runId: this.run.id, err });
      // Fail the run if the store still takes writes; otherwise the lease expires and recovery decides.
      await this.opts.store
        .transition(this.run.id, ['RUNNING'], 'FAILED', { stopReason: 'event_log_unavailable', errorMessage: 'Could not record a reply' }, this.opts.workerId)
        .catch(() => null);
      this.terminate('event_log_unavailable');
      return reject('RUN_NOT_ACTIVE', 'Event log unavailable; run stopped');
    }
  }

  private async handleAttempt(callId: number): Promise<AgentReply> {
    const blocked = await this.reserve(callId, { attempts: 1 });
    if (blocked) return blocked;
    const run = await this.opts.store.getRun(this.run.id);
    const attempt = run?.usage.attempts ?? 0;
    await this.event('attempt_started', { callId, attempt, max: this.run.budgets.maxAttempts });
    return { ok: true, value: { attempt, max: this.run.budgets.maxAttempts } };
  }

  private async handleModel(callId: number, raw: unknown): Promise<AgentReply> {
    const parsed = ModelRequestSchema.safeParse(raw);
    if (!parsed.success) return reject('INVALID_ARGS', 'Malformed model request');
    const request = parsed.data;
    const { model } = this.opts;
    const inBound = inputTokenBound(request);
    const reservedTokens = inBound + request.maxOutputTokens;
    const reservedCost = modelCostMicroUsd(model.pricing, inBound, request.maxOutputTokens);
    await this.event('model_call_started', { callId, provider: model.id, reservedTokens, reservedCostMicroUsd: reservedCost });

    const blocked = await this.reserve(callId, { modelCalls: 1, tokens: reservedTokens, costMicroUsd: reservedCost });
    if (blocked) {
      await this.event('model_call_rejected', { callId, code: blocked.ok ? null : blocked.error.code }).catch(() => {});
      return blocked;
    }

    const retries = this.opts.modelRetries ?? 2;
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        // No await between the successful reservation and this call: a kill
        // committed after the reservation is handled as an in-flight abort.
        const response = await model.generate(request, this.abort.signal);
        const actualTokens = response.usage.inputTokens + response.usage.outputTokens;
        const actualCost = modelCostMicroUsd(model.pricing, response.usage.inputTokens, response.usage.outputTokens);
        if (actualTokens > reservedTokens || actualCost > reservedCost) {
          // The provider broke its own bound. Usage stays at the reservation (never above budget); stop the run.
          await this.event('model_usage_violation', { callId, actualTokens, reservedTokens, actualCost, reservedCost });
          await this.fail('provider_usage_violation', 'Model provider reported usage above the reserved bound');
          return this.terminatedReply();
        }
        await this.opts.store.release(this.run.id, { tokens: reservedTokens - actualTokens, costMicroUsd: reservedCost - actualCost });
        const text = redactString(response.text);
        await this.event('model_call_completed', {
          callId,
          usage: response.usage,
          costMicroUsd: actualCost,
          durationMs: Date.now() - started,
          providerAttempts: attempt + 1,
          responseHash: hashValue(text),
        });
        return { ok: true, value: { text, usage: response.usage } };
      } catch (err) {
        if (this.abort.signal.aborted || this.terminatedReason) {
          await this.event('model_call_aborted', { callId, reason: this.terminatedReason }).catch(() => {});
          return this.terminatedReply();
        }
        const retryable = err instanceof ModelUnavailableError && err.retryable;
        if (retryable && attempt < retries) {
          await this.event('model_call_retry', { callId, attempt: attempt + 1, error: String((err as Error).message).slice(0, 300) });
          try {
            await abortableSleep((this.opts.retryBaseMs ?? 100) * 2 ** attempt, this.abort.signal);
          } catch {
            return this.terminatedReply();
          }
          continue;
        }
        // Nothing was consumed: return the whole reservation, then fail the run with a reason.
        await this.opts.store.release(this.run.id, { modelCalls: 1, tokens: reservedTokens, costMicroUsd: reservedCost });
        await this.event('model_call_failed', { callId, providerAttempts: attempt + 1, error: String((err as Error).message).slice(0, 300) });
        await this.fail('model_provider_unavailable', `Model provider failed after ${attempt + 1} attempt(s)`);
        return reject('MODEL_UNAVAILABLE', 'Model provider unavailable');
      }
    }
  }

  private async handleTool(callId: number, name: string, rawArgs: unknown): Promise<AgentReply> {
    const def = this.opts.tools.get(name);
    if (!def) return reject('UNKNOWN_TOOL', `Unknown tool '${name}'`);
    if (!this.opts.agent.allowedTools.includes(name)) {
      await this.event('policy_violation', { callId, tool: name, rule: 'tool_not_in_allow_list' });
      return reject('TOOL_NOT_ALLOWED', `Agent ${this.opts.agent.name} may not call '${name}'`);
    }
    const parsed = def.schema.safeParse(rawArgs);
    if (!parsed.success) return reject('INVALID_ARGS', `Invalid arguments for '${name}'`);
    const args = parsed.data;
    const argsHash = hashValue(args);

    if (this.opts.agent.approvalRequired.includes(name)) {
      const decision = await this.awaitApproval(callId, name, args, argsHash);
      if (decision) return decision;
    }

    const cost = def.costMicroUsd(args);
    const outputBytes = def.outputBytes?.(args) ?? 0;
    await this.event('tool_call_started', { callId, tool: name, argsHash, costMicroUsd: cost, outputBytes });
    const blocked = await this.reserve(callId, { toolCalls: 1, costMicroUsd: cost, outputBytes });
    if (blocked) {
      await this.event('tool_call_rejected', { callId, tool: name, code: blocked.ok ? null : blocked.error.code }).catch(() => {});
      return blocked;
    }

    const timeoutMs = Math.max(1, Math.min(def.timeoutMs, this.remainingWallMs()));
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(timeoutMs)]);
    const started = Date.now();
    let status: 'completed' | 'failed' = 'completed';
    let reply: AgentReply;
    try {
      const result = await raceAbort(def.execute(args, { runId: this.run.id, callId, signal, kiln: this.opts.kiln, store: this.opts.store }), signal);
      // Tool output is untrusted data, never instructions: labelled for the agent and the console.
      const content = redactPayload(result);
      const event = { callId, tool: name, durationMs: Date.now() - started, resultHash: hashValue(content), untrusted: true };
      await this.event('tool_call_completed', event);
      reply = { ok: true, value: { tool: name, untrusted: true, content } };
    } catch (err) {
      status = 'failed';
      if (this.terminatedReason) {
        reply = this.terminatedReply();
      } else if (signal.aborted) {
        reply = reject('TOOL_TIMEOUT', `Tool '${name}' exceeded ${timeoutMs}ms`);
      } else {
        reply = reject('TOOL_FAILED', redactString(String((err as Error)?.message ?? err)).slice(0, 500));
      }
      await this.event('tool_call_failed', { callId, tool: name, durationMs: Date.now() - started, code: reply.ok ? null : reply.error.code });
    }
    await this.opts.store.recordToolCall({
      id: newId('tcall'),
      runId: this.run.id,
      callId,
      tool: name,
      argsHash,
      resultRef: null,
      status,
      durationMs: Date.now() - started,
      costMicroUsd: cost,
    });
    return reply;
  }

  /** INV-8: blocks a gated tool until a human approves exactly these arguments. */
  private async awaitApproval(callId: number, tool: string, args: unknown, argsHash: string): Promise<AgentReply | null> {
    const approval = await this.opts.store.createApproval({
      id: newId('apr'),
      runId: this.run.id,
      callId,
      tool,
      argsHash,
      args,
      status: 'pending',
      requestedAt: new Date().toISOString(),
      decidedAt: null,
      decidedBy: null,
    });
    await this.event('approval_requested', { callId, approvalId: approval.id, tool, argsHash });
    for (;;) {
      if (this.terminatedReason) return this.terminatedReply();
      const current = await this.opts.store.getApprovalById(approval.id);
      if (current && current.status !== 'pending') {
        await this.event('approval_decided', { callId, approvalId: approval.id, decision: current.status, decidedBy: current.decidedBy });
        return current.status === 'approved' ? null : reject('APPROVAL_DENIED', `Approval for '${tool}' was denied`);
      }
      try {
        await abortableSleep(this.opts.approvalPollMs ?? 250, this.abort.signal);
      } catch {
        return this.terminatedReply();
      }
    }
  }
}

export function replyFromPayload(payload: Record<string, unknown>): AgentReply {
  return payload.ok
    ? { ok: true, value: payload.value ?? null }
    : { ok: false, error: payload.error as { code: AgentErrorCode; message: string } };
}

function summarizeRequest(call: AgentCall): unknown {
  if (call.kind !== 'model') return requestOf(call);
  const prompt = call.request?.prompt ?? '';
  return {
    purpose: call.request?.purpose,
    maxOutputTokens: call.request?.maxOutputTokens,
    prompt: prompt.length > PROMPT_LOG_LIMIT ? `${prompt.slice(0, PROMPT_LOG_LIMIT)}…[${prompt.length - PROMPT_LOG_LIMIT} more chars]` : prompt,
    hasContext: call.request?.context !== undefined,
  };
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      }
    );
  });
}
