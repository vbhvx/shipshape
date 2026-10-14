import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { Kiln } from '@/modules/kiln';
import { DEFAULT_BUDGETS } from '@/modules/agents/budgets';
import { builtinTools } from '@/modules/agents/builtin-tools';
import { DefaultAgentHost } from '@/modules/agents/host';
import { ScriptedModelProvider, type AgentModelProvider } from '@/modules/agents/model';
import { AgentRegistry, type AgentDefinition } from '@/modules/agents/registry';
import { ControlTowerService } from '@/modules/agents/service';
import type { ControlTowerStore } from '@/modules/agents/store/types';
import type { ToolDefinition, ToolRegistry } from '@/modules/agents/tools';
import { AgentWorker } from '@/modules/agents/worker';
import type { AgentRun, Budgets, ModelRequest } from '@/modules/agents/types';
import { kilnDriver } from './kiln';

export const OWNER = 'usr_agents_test';

export function agent(name: string, program: string, extra: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    name,
    version: '1.0.0',
    description: name,
    program,
    allowedTools: ['kiln.exec', 'artifact.write', 'deploy.publish', 'test.slow_effect', 'test.slow_idempotent'],
    approvalRequired: ['deploy.publish'],
    defaultBudgets: DEFAULT_BUDGETS,
    ...extra,
  };
}

/** A slow, non-idempotent tool for crash drills. */
export const slowEffectTool: ToolDefinition<{ ms: number }> = {
  name: 'test.slow_effect',
  description: 'test-only: waits then "does" something irreversible',
  schema: z.object({ ms: z.number().int() }).strict(),
  timeoutMs: 30_000,
  costMicroUsd: () => 1,
  dangerous: false,
  idempotent: false,
  execute: (args, ctx) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve({ done: true }), args.ms);
      ctx.signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(ctx.signal.reason);
      });
    }),
};

export const slowIdempotentTool: ToolDefinition<{ ms: number }> = { ...slowEffectTool, name: 'test.slow_idempotent', idempotent: true };

export interface Harness {
  store: ControlTowerStore;
  kiln: Kiln;
  model: ScriptedModelProvider;
  tools: ToolRegistry;
  agents: AgentRegistry;
  host: DefaultAgentHost;
  worker: AgentWorker;
  service: ControlTowerService;
  makeWorker(id: string, overrides?: { leaseMs?: number; model?: AgentModelProvider }): AgentWorker;
  start(agentName: string, input?: unknown, budgets?: Partial<Budgets>, seed?: number): Promise<AgentRun>;
  cleanup(): void;
}

export function echoModel(latencyMs = 0) {
  // Pure function of the request, like a temperature-0 model: re-asking gives the same answer.
  return new ScriptedModelProvider((req: ModelRequest) => `reply:${req.purpose}:${req.prompt.slice(0, 40)}`, { latencyMs });
}

export function harness(store: ControlTowerStore, defs: AgentDefinition[], model = echoModel()): Harness {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-test-'));
  const kiln = new Kiln({ root, driver: kilnDriver ?? undefined });
  const tools = builtinTools([slowEffectTool, slowIdempotentTool]);
  const agents = new AgentRegistry();
  for (const d of defs) agents.register(d);
  const host = new DefaultAgentHost(kiln);
  const makeWorker = (id: string, overrides: { leaseMs?: number; model?: AgentModelProvider } = {}) =>
    new AgentWorker({
      store,
      kiln,
      model: overrides.model ?? model,
      tools,
      agents,
      host,
      workerId: id,
      leaseMs: overrides.leaseMs ?? 5_000,
      killPollMs: 50,
      approvalPollMs: 25,
      retryBaseMs: 5,
    });
  const worker = makeWorker(`wrk_${Math.random().toString(36).slice(2)}`);
  const service = new ControlTowerService({ store, agents, host });
  return {
    store,
    kiln,
    model,
    tools,
    agents,
    host,
    worker,
    service,
    makeWorker,
    async start(agentName, input = {}, budgets = {}, seed = 7) {
      const { run } = await service.createRun(OWNER, { agent: agentName, input, budgets, seed });
      return run;
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 10_000, stepMs = 20): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
