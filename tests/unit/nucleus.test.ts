import { describe, expect, it } from 'vitest';
import { ScriptedModelProvider } from '@/modules/agents/model';
import { Nucleus, NucleusError, type AgentSpec, type NucleusTool } from '@/modules/nucleus';

const echoTool: NucleusTool = {
  name: 'echo',
  costMicroUsd: () => 10,
  execute: async (args) => ({ echoed: args }),
};

function make(opts: { maxConcurrent?: number; now?: { t: number }; handler?: (i: number) => string; latencyMs?: number } = {}) {
  const model = new ScriptedModelProvider((_r, i) => opts.handler?.(i) ?? 'ok', { latencyMs: opts.latencyMs });
  const clock = opts.now ? { now: () => opts.now!.t } : undefined;
  const nucleus = new Nucleus({ model, tools: [echoTool], maxConcurrent: opts.maxConcurrent, clock });
  return { nucleus, model };
}

const spec = (over: Partial<AgentSpec> & Pick<AgentSpec, 'run'>): AgentSpec => ({
  name: 'a1',
  version: '1',
  capabilities: ['model', 'tool:echo', 'memory:read', 'memory:write'],
  ...over,
});

describe('Nucleus lifecycle', () => {
  it('runs an agent to success with model, tool and memory use', async () => {
    const { nucleus } = make();
    const p = nucleus.spawn(
      spec({
        run: async (ctx) => {
          const m = await ctx.model({ purpose: 't', prompt: 'hi' });
          const t = await ctx.tool('echo', { x: 1 });
          ctx.memory.set('last', m.text);
          return { t };
        },
      })
    );
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('SUCCEEDED');
    expect(done.result).toEqual({ t: { echoed: { x: 1 } } });
    expect(done.usage.modelCalls).toBe(1);
    expect(done.usage.toolCalls).toBe(1);
    expect(done.usage.costMicroUsd).toBeGreaterThan(10);
    expect(nucleus.memory.snapshot('a1')).toEqual({ last: 'ok' });
    // events are hash chained and sequential
    expect(done.events.map((e) => e.seq)).toEqual(done.events.map((_, i) => i + 1));
    expect(new Set(done.events.map((e) => e.hash)).size).toBe(done.events.length);
  });

  it('marks a throwing agent FAILED', async () => {
    const { nucleus } = make();
    const p = nucleus.spawn(spec({ run: async () => { throw new Error('boom'); } }));
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('FAILED');
    expect(done.error).toBe('boom');
  });

  it('rejects invalid specs', () => {
    const { nucleus } = make();
    expect(() => nucleus.spawn(spec({ name: '../x', run: async () => 1 }))).toThrow(NucleusError);
    expect(() => nucleus.spawn(spec({ capabilities: ['shell' as never], run: async () => 1 }))).toThrow(/Unknown capability/);
  });

  it('redacts secrets from events and results', async () => {
    const { nucleus } = make();
    const p = nucleus.spawn(spec({ run: async (ctx) => { ctx.log('x', { apiKey: 'hunter2' }); return { password: 'p' }; } }));
    const done = await nucleus.wait(p.id);
    expect(JSON.stringify(done)).not.toContain('hunter2');
    expect(done.result).toEqual({ password: '[REDACTED]' });
  });
});

describe('Nucleus permissions', () => {
  it('denies capabilities that are not allowlisted and records it', async () => {
    const { nucleus, model } = make();
    const p = nucleus.spawn(
      spec({
        capabilities: ['tool:echo'],
        run: async (ctx) => {
          await ctx.model({ purpose: 't', prompt: 'x' });
        },
      })
    );
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('FAILED');
    expect(done.error).toMatch(/lacks capability model/);
    expect(model.invocations).toBe(0);
    expect(done.events.some((e) => e.type === 'capability_denied')).toBe(true);
  });

  it('denies unlisted tools and memory writes', async () => {
    const { nucleus } = make();
    const t = await nucleus.wait(nucleus.spawn(spec({ capabilities: ['model'], run: (ctx) => ctx.tool('echo', {}) })).id);
    expect(t.state).toBe('FAILED');
    const m = await nucleus.wait(nucleus.spawn(spec({ capabilities: ['memory:read'], run: async (ctx) => ctx.memory.set('a', 1) })).id);
    expect(m.error).toMatch(/memory:write/);
  });

  it('fails an agent that swallows a denial only if it keeps going wrongly: denial is catchable, budget is not', async () => {
    const { nucleus } = make();
    const p = nucleus.spawn(
      spec({
        capabilities: ['model'],
        budgets: { maxModelCalls: 1 },
        run: async (ctx) => {
          await ctx.tool('echo', {}).catch(() => 'denied ok');
          await ctx.model({ purpose: 't', prompt: 'a' });
          await ctx.model({ purpose: 't', prompt: 'b' }).catch(() => undefined); // swallowed
          return 'kept going';
        },
      })
    );
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('BUDGET_EXCEEDED');
  });
});

describe('Nucleus budgets', () => {
  it('stops at the model-call limit and never calls the provider past it', async () => {
    const { nucleus, model } = make();
    const p = nucleus.spawn(
      spec({
        budgets: { maxModelCalls: 2 },
        run: async (ctx) => {
          for (;;) await ctx.model({ purpose: 't', prompt: 'again' });
        },
      })
    );
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('BUDGET_EXCEEDED');
    expect(model.invocations).toBe(2);
    expect(done.usage.modelCalls).toBe(2);
  });

  it('stops at the tool-call limit', async () => {
    const { nucleus } = make();
    const done = await nucleus.wait(
      nucleus.spawn(spec({ budgets: { maxToolCalls: 3 }, run: async (ctx) => { for (;;) await ctx.tool('echo', {}); } })).id
    );
    expect(done.state).toBe('BUDGET_EXCEEDED');
    expect(done.usage.toolCalls).toBe(3);
  });

  it('refuses a model call whose worst case would exceed the token budget', async () => {
    const { nucleus, model } = make();
    const done = await nucleus.wait(
      nucleus.spawn(spec({ budgets: { maxTokens: 50 }, run: (ctx) => ctx.model({ purpose: 't', prompt: 'x', maxOutputTokens: 500 }) })).id
    );
    expect(done.state).toBe('BUDGET_EXCEEDED');
    expect(model.invocations).toBe(0);
  });

  it('refuses a call that would exceed the spend budget', async () => {
    const { nucleus } = make();
    const done = await nucleus.wait(
      nucleus.spawn(spec({ budgets: { maxCostMicroUsd: 5 }, run: (ctx) => ctx.tool('echo', {}) })).id
    );
    expect(done.state).toBe('BUDGET_EXCEEDED');
    expect(done.usage.costMicroUsd).toBe(0);
  });

  it('times out on wall time and refuses calls afterwards', async () => {
    const { nucleus, model } = make({ latencyMs: 400 });
    const p = nucleus.spawn(
      spec({
        budgets: { maxWallMs: 100 },
        run: async (ctx) => {
          await ctx.model({ purpose: 't', prompt: 'slow' }).catch(() => undefined);
          await ctx.model({ purpose: 't', prompt: 'after' });
        },
      })
    );
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('TIMED_OUT');
    await new Promise((r) => setTimeout(r, 50));
    expect(model.invocations).toBe(1);
  });
});

describe('Nucleus kill', () => {
  it('kills a running process and blocks further effects', async () => {
    const { nucleus, model } = make({ latencyMs: 300 });
    const p = nucleus.spawn(
      spec({
        run: async (ctx) => {
          await ctx.model({ purpose: 't', prompt: '1' }).catch(() => undefined);
          await ctx.model({ purpose: 't', prompt: '2' }).catch(() => undefined);
          await ctx.tool('echo', {}).catch(() => undefined);
          return 'unreachable-result';
        },
      })
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(nucleus.kill(p.id, 'operator')).toBe(true);
    const done = await nucleus.wait(p.id);
    expect(done.state).toBe('KILLED');
    expect(done.stopReason).toBe('operator');
    await new Promise((r) => setTimeout(r, 50));
    expect(model.invocations).toBe(1);
    expect(done.usage.toolCalls).toBe(0);
    expect(done.result).toBeNull();
    expect(nucleus.kill(p.id)).toBe(false); // terminal is final
  });

  it('kills a pending process before it starts', async () => {
    const { nucleus } = make({ maxConcurrent: 1 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    nucleus.spawn(spec({ name: 'blocker', run: () => gate }));
    let started = false;
    const waiting = nucleus.spawn(spec({ name: 'waiter', run: async () => { started = true; } }));
    expect(waiting.state).toBe('PENDING');
    nucleus.kill(waiting.id);
    release();
    await nucleus.wait(waiting.id);
    expect(waiting.state).toBe('KILLED');
    expect(started).toBe(false);
  });
});

describe('Nucleus memory', () => {
  it('persists across processes of one agent and is isolated between agents', async () => {
    const { nucleus } = make();
    await nucleus.wait(nucleus.spawn(spec({ name: 'alice', run: async (c) => c.memory.set('n', 1) })).id);
    const again = await nucleus.wait(nucleus.spawn(spec({ name: 'alice', run: async (c) => c.memory.get('n') })).id);
    expect(again.result).toBe(1);
    const other = await nucleus.wait(nucleus.spawn(spec({ name: 'bob', run: async (c) => ({ v: c.memory.get('n') ?? null, k: c.memory.keys() }) })).id);
    expect(other.result).toEqual({ v: null, k: [] });
  });

  it('enforces key and byte quotas without partial writes', async () => {
    const { nucleus } = make();
    const keys = await nucleus.wait(
      nucleus.spawn(spec({ memoryQuota: { maxKeys: 2 }, run: async (c) => { c.memory.set('a', 1); c.memory.set('b', 1); c.memory.set('c', 1); } })).id
    );
    expect(keys.error).toMatch(/key quota/);
    expect(Object.keys(nucleus.memory.snapshot('a1'))).toEqual(['a', 'b']);
    const bytes = await nucleus.wait(
      nucleus.spawn(spec({ name: 'big', memoryQuota: { maxBytes: 20 }, run: async (c) => c.memory.set('k', 'x'.repeat(100)) })).id
    );
    expect(bytes.error).toMatch(/byte quota/);
    expect(nucleus.memory.snapshot('big')).toEqual({});
  });
});

describe('Nucleus scheduling', () => {
  it('caps concurrency and runs higher priority first', async () => {
    const { nucleus } = make({ maxConcurrent: 1 });
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    nucleus.spawn(spec({ name: 'first', run: () => gate }));
    const lo = nucleus.spawn(spec({ name: 'lo', run: async () => { order.push('lo'); } }), { priority: 0 });
    const hi = nucleus.spawn(spec({ name: 'hi', run: async () => { order.push('hi'); } }), { priority: 5 });
    expect(nucleus.list().filter((p) => p.state === 'RUNNING')).toHaveLength(1);
    release();
    await Promise.all([nucleus.wait(lo.id), nucleus.wait(hi.id)]);
    expect(order).toEqual(['hi', 'lo']);
  });

  it('starts delayed runs only when due and repeats up to maxRuns without bursting', async () => {
    const now = { t: 1000 };
    const { nucleus } = make({ now });
    const sid = nucleus.schedule(spec({ run: async () => 'tick' }), { runAt: 2000, everyMs: 1000, maxRuns: 2 });
    expect(nucleus.list()).toHaveLength(0);
    now.t = 2000;
    nucleus.tick();
    expect(nucleus.list()).toHaveLength(1);
    nucleus.tick(); // same instant: no duplicate
    expect(nucleus.list()).toHaveLength(1);
    await nucleus.wait(nucleus.list()[0].id);
    now.t = 9000; // long gap: one catch-up run, not seven
    nucleus.tick();
    await Promise.all(nucleus.list().map((p) => nucleus.wait(p.id)));
    expect(nucleus.list()).toHaveLength(2);
    expect(nucleus.scheduleInfo(sid)).toBeUndefined(); // maxRuns reached
    now.t = 20000;
    nucleus.tick();
    expect(nucleus.list()).toHaveLength(2);
  });

  it('skips a beat while the previous run is still active, and cancel stops the schedule', async () => {
    const now = { t: 0 };
    const { nucleus } = make({ now });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const sid = nucleus.schedule(spec({ run: () => gate }), { everyMs: 10 });
    now.t = 10;
    nucleus.tick();
    now.t = 20;
    nucleus.tick();
    expect(nucleus.list()).toHaveLength(1);
    release();
    await nucleus.wait(nucleus.list()[0].id);
    expect(nucleus.cancelSchedule(sid)).toBe(true);
    now.t = 100;
    nucleus.tick();
    expect(nucleus.list()).toHaveLength(1);
  });
});
