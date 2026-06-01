import { describe, it, expect } from 'vitest';
import { Kiln } from '@/modules/kiln';
import { DEFAULT_BUDGETS } from '@/modules/agents/budgets';
import { builtinTools } from '@/modules/agents/builtin-tools';
import { CATALOG } from '@/modules/agents/catalog';
import { InProcessAgentHost } from '@/modules/agents/host';
import { ScriptedModelProvider } from '@/modules/agents/model';
import { AgentRegistry, type AgentContext, type AgentDefinition } from '@/modules/agents/registry';
import { ControlTowerService } from '@/modules/agents/service';
import { MemoryControlTowerStore } from '@/modules/agents/store/memory-store';
import { AgentWorker } from '@/modules/agents/worker';

/**
 * Enforcer rules that need no OS sandbox: trusted in-process test agents,
 * the same enforcer and store. Runs on every machine (including CI without
 * Docker); the sandboxed versions are in tests/integration/agent-enforcer.
 */

const OWNER = 'usr_core';

function setup(defs: AgentDefinition[], opts: { store?: MemoryControlTowerStore; model?: ScriptedModelProvider } = {}) {
  const store = opts.store ?? new MemoryControlTowerStore();
  const agents = new AgentRegistry();
  defs.forEach((d) => agents.register(d));
  const model = opts.model ?? new ScriptedModelProvider((r) => `ok:${r.prompt}`);
  const host = new InProcessAgentHost();
  // A Kiln with no available driver: anything that tried to execute code would fail closed.
  const kiln = new Kiln({ driver: { name: 'none', isAvailable: async () => false, start: async () => { throw new Error('no sandbox in unit tests'); } } });
  const worker = new AgentWorker({ store, kiln, model, tools: builtinTools(), agents, host, killPollMs: 20, approvalPollMs: 10 });
  const service = new ControlTowerService({ store, agents, host });
  return { store, model, worker, service };
}

const def = (name: string, fn: (ctx: AgentContext) => Promise<unknown>, extra: Partial<AgentDefinition> = {}): AgentDefinition => ({
  name,
  version: '1.0.0',
  description: name,
  inProcess: fn,
  allowedTools: ['artifact.write', 'deploy.publish'],
  approvalRequired: ['deploy.publish'],
  defaultBudgets: DEFAULT_BUDGETS,
  ...extra,
});

describe('enforcer core rules (in-process agents)', () => {
  it('stops a model-call loop at its budget and never calls the provider past it', async () => {
    const { model, worker, service } = setup([def('loop', async (ctx) => { for (;;) await ctx.model({ purpose: 'x', prompt: 'p', maxOutputTokens: 5 }); })]);
    const { run } = await service.createRun(OWNER, { agent: 'loop', budgets: { maxModelCalls: 4 } });
    const final = (await worker.runById(run.id))!;
    expect(final.status).toBe('BUDGET_EXCEEDED');
    expect(final.usage.modelCalls).toBe(4);
    expect(model.invocations).toBe(4);
  });

  it('refunds unused token reservation so usage reflects actual spend', async () => {
    const { worker, service } = setup([def('one', async (ctx) => (await ctx.model({ purpose: 'x', prompt: 'hello', maxOutputTokens: 1000 })).text)]);
    const { run } = await service.createRun(OWNER, { agent: 'one' });
    const final = (await worker.runById(run.id))!;
    expect(final.status).toBe('SUCCEEDED');
    expect(final.usage.tokens).toBeLessThan(20); // reserved 1005, charged actual
    expect(final.usage.tokens).toBeGreaterThan(0);
  });

  it('after a kill, every further call is refused and the provider is never called again', async () => {
    const model = new ScriptedModelProvider((r) => `ok:${r.prompt}`, { latencyMs: 30 });
    const codes: string[] = [];
    const { worker, service } = setup(
      [def('stubborn', async (ctx) => { for (let i = 0; i < 50; i++) { try { await ctx.model({ purpose: 'x', prompt: `p${i}`, maxOutputTokens: 5 }); } catch (e) { codes.push((e as { code: string }).code); } } })],
      { model }
    );
    const { run } = await service.createRun(OWNER, { agent: 'stubborn' });
    const done = worker.runById(run.id);
    while (model.invocations < 2) await new Promise((r) => setTimeout(r, 5));
    await service.kill(OWNER, run.id, 'tester');
    const final = (await done)!;
    const calls = model.invocations;
    await new Promise((r) => setTimeout(r, 100));
    expect(final.status).toBe('KILLED');
    expect(model.invocations).toBe(calls);
    expect(model.log.at(-1)!.aborted).toBe(true);
  });

  it('gates an approval-required tool and binds the approval to the exact call', async () => {
    const { store, worker, service } = setup([
      def('pub', async (ctx) => {
        await ctx.tool('artifact.write', { path: 'a.txt', content: 'x' });
        return (await ctx.tool('deploy.publish', { target: 'demo', artifactPaths: ['a.txt'] })).content;
      }),
    ]);
    const { run } = await service.createRun(OWNER, { agent: 'pub' });
    const done = worker.runById(run.id);
    let pending;
    while (!(pending = (await store.listApprovals(run.id)).find((a) => a.status === 'pending'))) await new Promise((r) => setTimeout(r, 5));
    expect(pending.args).toEqual({ target: 'demo', artifactPaths: ['a.txt'] });
    await expect(service.decideApproval('usr_other', run.id, pending.id, 'approved', 'x')).rejects.toThrow('Run not found');
    await service.decideApproval(OWNER, run.id, pending.id, 'approved', OWNER);
    await expect(service.decideApproval(OWNER, run.id, pending.id, 'denied', OWNER)).rejects.toThrow(/already/);
    expect((await done)!.result).toMatchObject({ simulated: true });
  });

  it('never delivers a result it could not record (INV-5)', async () => {
    class FlakyLog extends MemoryControlTowerStore {
      override async appendEvent(runId: string, type: string, payload: Record<string, unknown>) {
        if (type === 'call_replied' && payload.ok && (payload.value as { text?: string })?.text) throw new Error('log down');
        return super.appendEvent(runId, type, payload);
      }
    }
    let received: unknown = 'nothing';
    const { worker, service } = setup(
      [def('reader', async (ctx) => { try { received = await ctx.model({ purpose: 'x', prompt: 'secret-free', maxOutputTokens: 5 }); } catch (e) { received = (e as { code: string }).code; } return null; })],
      { store: new FlakyLog() }
    );
    const { run } = await service.createRun(OWNER, { agent: 'reader' });
    const final = (await worker.runById(run.id))!;
    expect(['RUN_NOT_ACTIVE', 'KILLED']).toContain(received); // an error, never the unrecorded model text
    expect(final.status).toBe('FAILED');
    expect(final.stopReason).toBe('event_log_unavailable');
  });

  it('does not let the agent change its own budgets', async () => {
    const { worker, service } = setup([
      def('tamper', async (ctx) => {
        (ctx.budgets as { maxModelCalls: number }).maxModelCalls = 10_000;
        for (;;) await ctx.model({ purpose: 'x', prompt: 'p', maxOutputTokens: 5 });
      }),
    ]);
    const { run } = await service.createRun(OWNER, { agent: 'tamper', budgets: { maxModelCalls: 2 } });
    const final = (await worker.runById(run.id))!;
    expect(final.usage.modelCalls).toBe(2);
    expect(final.budgets.maxModelCalls).toBe(2);
  });

  it('fails a run cleanly when no sandbox is available instead of running it on the host (INV-2)', async () => {
    const agents = new AgentRegistry().register({ ...CATALOG[2] });
    const store = new MemoryControlTowerStore();
    const kiln = new Kiln({ driver: { name: 'none', isAvailable: async () => false, start: async () => { const { SandboxUnavailableError } = await import('@/modules/kiln'); throw new SandboxUnavailableError('none'); } } });
    const { DefaultAgentHost } = await import('@/modules/agents/host');
    const host = new DefaultAgentHost(kiln);
    const model = new ScriptedModelProvider(() => 'x');
    const worker = new AgentWorker({ store, kiln, model, tools: builtinTools(), agents, host });
    const service = new ControlTowerService({ store, agents, host });
    const { run } = await service.createRun(OWNER, { agent: CATALOG[2].name });
    const final = (await worker.runById(run.id))!;
    expect(final.status).toBe('FAILED');
    expect(final.stopReason).toBe('sandbox_unavailable');
    expect(model.invocations).toBe(0);
  });
});

describe('production agent catalogue', () => {
  it('runs every shipped agent as a sandboxed program, never in-process', () => {
    for (const a of CATALOG) {
      expect(a.program, `${a.name}@${a.version}`).toBeTruthy();
      expect(a.inProcess, `${a.name}@${a.version}`).toBeUndefined();
    }
  });

  it('gates every dangerous tool an agent is allowed to call', () => {
    const tools = builtinTools();
    for (const a of CATALOG) {
      for (const name of a.allowedTools) {
        if (tools.get(name)?.dangerous) expect(a.approvalRequired, `${a.name} → ${name}`).toContain(name);
      }
    }
  });
});
