import { describe, expect, it } from 'vitest';
import { ScriptedModelProvider } from '@/modules/agents/model';
import { Nucleus, type AgentSpec } from '@/modules/nucleus';
import { Weave, WeaveError, type WorkflowDefinition } from '@/modules/weave';

function setup() {
  const now = { t: 1000 };
  const clock = { now: () => now.t };
  const nucleus = new Nucleus({ model: new ScriptedModelProvider(() => 'draft text'), clock });
  const weave = new Weave({ nucleus, clock });
  return { now, nucleus, weave };
}

const writer: AgentSpec = {
  name: 'writer',
  version: '1',
  capabilities: ['model'],
  run: async (ctx) => (await ctx.model({ purpose: 'w', prompt: String(ctx.input) })).text,
};

const executed: string[] = [];
const flow = (over: Partial<Extract<WorkflowDefinition['steps'][number], { kind: 'approval' }>> = {}): WorkflowDefinition => ({
  name: 'publish',
  version: '1',
  steps: [
    { id: 'draft', kind: 'agent', spec: writer, input: (c) => `write about ${c.input}` },
    { id: 'gate', kind: 'approval', prompt: (c) => `Publish: ${c.outputs.draft}?`, approvers: ['alice'], timeoutMs: 5000, onTimeout: 'reject', ...over },
    { id: 'ship', kind: 'task', run: (c) => { executed.push('ship'); return { shipped: c.outputs.draft }; } },
  ],
});

describe('Weave workflows', () => {
  it('pauses at the gate, then resumes on approval and finishes', async () => {
    executed.length = 0;
    const { weave } = setup();
    weave.register(flow());
    const run = weave.start('publish', 'cats');
    await weave.settled(run.id);
    expect(run.state).toBe('WAITING_APPROVAL');
    expect(run.steps[1].gate?.prompt).toBe('Publish: draft text?');
    expect(executed).toEqual([]); // W-1
    weave.approve(run.id, 'gate', 'alice');
    await weave.settled(run.id);
    expect(run.state).toBe('SUCCEEDED');
    expect(executed).toEqual(['ship']);
    expect(run.outputs.ship).toEqual({ shipped: 'draft text' });
  });

  it('rejection ends the run and later steps never run', async () => {
    executed.length = 0;
    const { weave } = setup();
    weave.register(flow());
    const run = weave.start('publish', 'x');
    await weave.settled(run.id);
    weave.reject(run.id, 'gate', 'alice', 'tone is off');
    expect(run.state).toBe('REJECTED');
    expect(run.error).toBe('tone is off');
    expect(run.steps[2].state).toBe('SKIPPED');
    await new Promise((r) => setTimeout(r, 20));
    expect(executed).toEqual([]);
  });

  it('refuses unauthorised, wrong-step and repeated decisions', async () => {
    const { weave } = setup();
    weave.register(flow());
    const run = weave.start('publish', 'x');
    await weave.settled(run.id);
    expect(() => weave.approve(run.id, 'gate', 'mallory')).toThrowError(expect.objectContaining({ code: 'NOT_AUTHORISED' }));
    expect(run.state).toBe('WAITING_APPROVAL');
    expect(() => weave.approve(run.id, 'ship', 'alice')).toThrowError(expect.objectContaining({ code: 'WRONG_STEP' }));
    weave.approve(run.id, 'gate', 'alice');
    expect(() => weave.reject(run.id, 'gate', 'alice')).toThrowError(expect.objectContaining({ code: 'ALREADY_DECIDED' }));
    await weave.settled(run.id);
    expect(run.state).toBe('SUCCEEDED');
  });

  it('times out a gate: reject policy fails the run, approve policy continues', async () => {
    executed.length = 0;
    const a = setup();
    a.weave.register(flow());
    const r1 = a.weave.start('publish', 'x');
    await a.weave.settled(r1.id);
    a.now.t += 4999;
    a.weave.tick();
    expect(r1.state).toBe('WAITING_APPROVAL');
    a.now.t += 1;
    a.weave.tick();
    expect(r1.state).toBe('TIMED_OUT');
    expect(executed).toEqual([]);
    expect(() => a.weave.approve(r1.id, 'gate', 'alice')).toThrowError(WeaveError); // late decision ignored (W-5)

    const b = setup();
    b.weave.register(flow({ onTimeout: 'approve' }));
    const r2 = b.weave.start('publish', 'x');
    await b.weave.settled(r2.id);
    b.now.t += 6000;
    b.weave.tick();
    await b.weave.settled(r2.id);
    expect(r2.state).toBe('SUCCEEDED');
    expect(r2.steps[1].gate?.decision?.outcome).toBe('timed_out_approved');
  });

  it('fails the run with the cause when an agent step exceeds its budget', async () => {
    const { weave } = setup();
    const hog: AgentSpec = { ...writer, name: 'hog', budgets: { maxModelCalls: 1 }, run: async (c) => { await c.model({ purpose: 'a', prompt: 'a' }); await c.model({ purpose: 'b', prompt: 'b' }); } };
    weave.register({ name: 'w', version: '1', steps: [{ id: 'a', kind: 'agent', spec: hog }, flow().steps[1], flow().steps[2]] });
    const run = weave.start('w');
    await weave.settled(run.id);
    expect(run.state).toBe('FAILED');
    expect(run.error).toMatch(/BUDGET_EXCEEDED/);
    expect(run.steps.map((s) => s.state)).toEqual(['FAILED', 'SKIPPED', 'SKIPPED']);
  });

  it('fails when a task throws', async () => {
    const { weave } = setup();
    weave.register({ name: 't', version: '1', steps: [{ id: 'x', kind: 'task', run: () => { throw new Error('nope'); } }] });
    const run = weave.start('t');
    await weave.settled(run.id);
    expect(run.state).toBe('FAILED');
    expect(run.error).toBe('x: nope');
  });

  it('cancels while waiting and ignores later decisions', async () => {
    const { weave } = setup();
    weave.register(flow());
    const run = weave.start('publish', 'x');
    await weave.settled(run.id);
    weave.cancel(run.id);
    expect(run.state).toBe('CANCELLED');
    expect(() => weave.approve(run.id, 'gate', 'alice')).toThrowError(expect.objectContaining({ code: 'NOT_WAITING' }));
  });

  it('cancels while an agent step is running and kills its process', async () => {
    const { weave, nucleus } = setup();
    const slow: AgentSpec = { ...writer, name: 'slow', run: (ctx) => new Promise((_, rej) => ctx.signal.addEventListener('abort', () => rej(ctx.signal.reason))) };
    weave.register({ name: 's', version: '1', steps: [{ id: 'a', kind: 'agent', spec: slow }] });
    const run = weave.start('s');
    await new Promise((r) => setTimeout(r, 10));
    weave.cancel(run.id);
    await weave.settled(run.id);
    expect(run.state).toBe('CANCELLED');
    expect(nucleus.list()[0].state).toBe('KILLED');
  });

  it('survives snapshot and restore on another engine without re-running done steps', async () => {
    executed.length = 0;
    const first = setup();
    first.weave.register(flow());
    const run = first.weave.start('publish', 'dogs');
    await first.weave.settled(run.id);
    const stored = JSON.parse(JSON.stringify(first.weave.snapshot(run.id)));

    const second = setup();
    second.weave.register(flow());
    const restored = second.weave.restore(stored);
    expect(restored.state).toBe('WAITING_APPROVAL');
    expect(second.nucleus.list()).toHaveLength(0); // draft agent was not re-run
    second.weave.approve(restored.id, 'gate', 'alice');
    await second.weave.settled(restored.id);
    expect(restored.state).toBe('SUCCEEDED');
    expect(restored.outputs.draft).toBe('draft text');
    expect(second.nucleus.list()).toHaveLength(0);
  });

  it('restoring a mid-step run restarts that step; version mismatch is refused', async () => {
    const a = setup();
    a.weave.register(flow());
    const stuck = a.weave.start('publish', 'x');
    const snap = JSON.parse(JSON.stringify(a.weave.snapshot(stuck.id))); // draft still RUNNING
    expect(snap.steps[0].state).toBe('RUNNING');
    const b = setup();
    b.weave.register(flow());
    const restored = b.weave.restore(snap);
    await b.weave.settled(restored.id);
    expect(restored.state).toBe('WAITING_APPROVAL');
    expect(restored.history.some((h) => h.type === 'resumed')).toBe(true);

    const c = setup();
    c.weave.register({ ...flow(), version: '2' });
    expect(() => c.weave.restore(snap)).toThrowError(expect.objectContaining({ code: 'VERSION_MISMATCH' }));
  });

  it('validates definitions', () => {
    const { weave } = setup();
    expect(() => weave.register({ name: 'e', version: '1', steps: [] })).toThrow(WeaveError);
    expect(() => weave.register({ name: 'd', version: '1', steps: [{ id: 'a', kind: 'task', run: () => 1 }, { id: 'a', kind: 'task', run: () => 1 }] })).toThrow(/duplicate/);
    expect(() => weave.register(flow({ timeoutMs: 0 }))).toThrow(/timeout/);
    expect(() => weave.start('missing')).toThrowError(expect.objectContaining({ code: 'UNKNOWN_WORKFLOW' }));
  });
});
