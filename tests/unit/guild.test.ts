import { describe, expect, it } from 'vitest';
import { ScriptedModelProvider } from '@/modules/agents/model';
import { Guild, GuildConfigError, checkWritePath, type GuildAction, type GuildMember, type GuildRules } from '@/modules/guild';

const model = () => new ScriptedModelProvider(() => 'm');

const planner = (acts: GuildAction[]): GuildMember => script('planner', ['say', 'finish'], acts);
const builder = (acts: GuildAction[]): GuildMember => script('builder', ['say', 'write'], acts);
const reviewer = (acts: GuildAction[]): GuildMember => script('reviewer', ['say', 'approve', 'request_changes'], acts);

function script(role: string, allowed: GuildMember['allowed'], acts: GuildAction[]): GuildMember {
  let i = 0;
  return { role, allowed, act: () => acts[Math.min(i++, acts.length - 1)] };
}
const say = (content: string, to?: string): GuildAction => ({ type: 'say', content, to });
const write = (path: string, content: string): GuildAction => ({ type: 'write', path, content });

const run = (members: GuildMember[], rules: Partial<GuildRules> = {}, m = model()) =>
  new Guild({ members, rules: { maxTurns: 20, ...rules }, model: m }).run();

describe('Guild cooperation', () => {
  it('plans, builds, requests changes, rebuilds and ends on approval', async () => {
    const r = await run([
      planner([say('plan: write a.txt')]),
      builder([write('a.txt', 'v1'), write('a.txt', 'v2')]),
      reviewer([{ type: 'request_changes', notes: 'fix it' }, { type: 'approve' }]),
    ]);
    expect(r.reason).toBe('approved');
    expect(r.files).toEqual({ 'a.txt': 'v2' });
    expect(r.approved).toBe(true);
    expect(r.transcript.map((t) => `${t.role}:${t.action.type}`)).toEqual([
      'planner:say', 'builder:write', 'reviewer:request_changes', 'planner:say', 'builder:write', 'reviewer:approve',
    ]);
    expect(r.transcript.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('shows each member the shared transcript and a copy it cannot use to edit history', async () => {
    const seen: number[] = [];
    const spy: GuildMember = {
      role: 'builder',
      allowed: ['say', 'write'],
      act: (view) => {
        seen.push(view.transcript.length);
        (view.transcript as unknown as { role: string }[])[0].role = 'hacked';
        return write('a', 'x');
      },
    };
    const r = await run([planner([say('hi')]), spy, reviewer([{ type: 'approve' }])]);
    expect(seen).toEqual([1]);
    expect(r.transcript[0].role).toBe('planner');
  });

  it('routes the next turn with `to`', async () => {
    const r = await run([planner([say('over to reviewer', 'reviewer')]), builder([write('a', '1')]), reviewer([{ type: 'say', content: 'nothing to review' }, { type: 'approve' }])], {
      maxTurns: 3,
    });
    expect(r.transcript.slice(0, 2).map((t) => t.role)).toEqual(['planner', 'reviewer']);
  });
});

describe('Guild permissions', () => {
  it('refuses actions outside the role and never applies them', async () => {
    const rogue = script('builder', ['say'], [write('evil.txt', 'x'), say('sorry')]);
    const r = await run([rogue], { maxViolations: 5, maxTurns: 3 });
    expect(r.files).toEqual({});
    expect(r.transcript[0].status).toBe('refused');
    expect(r.transcript[0].refusal).toMatch(/may not write/);
  });

  it('ends after too many violations', async () => {
    const rogue = script('builder', ['say'], [write('a', 'x')]);
    const r = await run([rogue], { maxViolations: 2 });
    expect(r.reason).toBe('violations');
    expect(r.turns).toBe(2);
  });

  it('refuses unsafe paths, oversize files, too many files, approval of nothing and unapproved finish', async () => {
    for (const p of ['../x', '/etc/passwd', '.env', 'a/../b', 'a//b', '']) expect(checkWritePath(p), p).not.toBeNull();
    expect(checkWritePath('src/app.js')).toBeNull();
    const b = script('builder', ['write', 'say', 'approve', 'finish'], [
      write('../x', '1'), write('big', 'x'.repeat(50)), write('f1', '1'), write('f2', '1'), { type: 'finish', summary: 's' },
    ]);
    const r = await run([b], { maxViolations: 10, maxFileBytes: 10, maxFiles: 1, requireApproval: true, maxTurns: 5, maxStalledTurns: 10 });
    expect(r.transcript.map((t) => t.refusal)).toEqual(['unsafe path', 'file too large', undefined, 'too many files', 'finish requires approval of the current workspace']);
    expect(Object.keys(r.files)).toEqual(['f1']);
    const early = await run([reviewer([{ type: 'approve' }, say('ok')])], { maxViolations: 1 });
    expect(early.transcript[0].refusal).toBe('nothing to approve');
    expect(early.reason).toBe('violations');
  });

  it('refuses malformed actions', async () => {
    const m: GuildMember = { role: 'x', allowed: ['say'], act: () => ({ type: 'rm -rf' }) as never };
    const r = await run([m], { maxViolations: 1 });
    expect(r.transcript[0].refusal).toBe('malformed action');
  });

  it('finish needs approval of the current version when required', async () => {
    const fin = script('planner', ['finish', 'say'], [say('wait'), { type: 'finish', summary: 'done' }]);
    const r = await run([builder([write('a', '1')]), reviewer([{ type: 'approve' }]), fin], { requireApproval: true, endOnApprove: false, sequence: ['builder', 'reviewer', 'planner', 'planner'] });
    expect(r.reason).toBe('finished');
    expect(r.summary).toBe('done');
  });
});

describe('Guild limits and termination', () => {
  it('stops at maxTurns', async () => {
    const talk = script('a', ['say'], Array.from({ length: 50 }, (_, i) => say(`m${i}`)));
    const r = await run([talk], { maxTurns: 4 });
    expect(r.reason).toBe('max_turns');
    expect(r.turns).toBe(4);
  });

  it('stops at the per-role turn limit before that role exceeds it', async () => {
    let builderCalls = 0;
    const b: GuildMember = { role: 'builder', allowed: ['write'], act: () => write(`f${builderCalls++}`, 'x') };
    const r = await run([planner([say('go')]), b, reviewer([say('hmm')])], { maxTurnsPerRole: { builder: 2 }, maxTurns: 50, maxStalledTurns: 50 });
    expect(r.reason).toBe('role_turn_limit');
    expect(builderCalls).toBe(2);
  });

  it('detects a looping pair as stalled', async () => {
    const r = await run([script('a', ['say'], [say('ping')]), script('b', ['say'], [say('pong')])], { maxTurns: 100, maxStalledTurns: 3 });
    expect(r.reason).toBe('stalled');
    expect(r.turns).toBeLessThan(10);
  });

  it('supports a custom termination predicate', async () => {
    const talk = script('a', ['say'], Array.from({ length: 50 }, (_, i) => say(`m${i}`)));
    const r = await run([talk], { until: (t) => (t.length === 3 ? 'three is enough' : null) });
    expect(r.reason).toBe('custom');
    expect(r.detail).toBe('three is enough');
  });

  it('enforces the shared model budget and never calls the provider past it', async () => {
    const m = model();
    const asker = (role: string): GuildMember => ({ role, allowed: ['say'], act: async (_v, t) => { const r = await t.model({ purpose: 'x', prompt: 'p' }); return say(`${role}:${r.text}:${Math.random()}`); } });
    const r = await run([asker('a'), asker('b')], { maxModelCalls: 3, maxTurns: 50 }, m);
    expect(r.reason).toBe('budget');
    expect(m.invocations).toBe(3);
    expect(r.usage.modelCalls).toBe(3);
  });

  it('enforces the token budget with a worst-case reservation', async () => {
    const m = model();
    const big: GuildMember = { role: 'a', allowed: ['say'], act: async (_v, t) => { await t.model({ purpose: 'x', prompt: 'p', maxOutputTokens: 5000 }); return say('x'); } };
    const r = await run([big], { maxTokens: 1000 }, m);
    expect(r.reason).toBe('budget');
    expect(m.invocations).toBe(0);
  });

  it('turns a throwing member into member_error', async () => {
    const r = await run([{ role: 'a', allowed: ['say'], act: () => { throw new Error('kaput'); } }]);
    expect(r.reason).toBe('member_error');
    expect(r.detail).toBe('a: kaput');
  });

  it('honours the abort signal', async () => {
    const ac = new AbortController();
    const talk: GuildMember = { role: 'a', allowed: ['say'], act: () => { ac.abort(); return say('x'); } };
    const r = await new Guild({ members: [talk], rules: { maxTurns: 10 }, model: model(), signal: ac.signal }).run();
    expect(r.reason).toBe('aborted');
  });

  it('redacts secrets in the transcript', async () => {
    const r = await run([script('a', ['say', 'finish'], [say('key sk_live_abcdefghijklmnop1234'), { type: 'finish', summary: 'ok' }])]);
    expect(JSON.stringify(r.transcript)).not.toContain('sk_live_abcdefghijklmnop1234');
  });

  it('validates configuration', () => {
    const base = { model: model(), rules: { maxTurns: 1 } };
    expect(() => new Guild({ ...base, members: [] })).toThrow(GuildConfigError);
    expect(() => new Guild({ ...base, members: [planner([say('a')]), planner([say('b')])] })).toThrow(/Duplicate/);
    expect(() => new Guild({ ...base, members: [planner([say('a')])], rules: { maxTurns: 1, sequence: ['ghost'] } })).toThrow(/unknown role/);
    expect(() => new Guild({ ...base, members: [planner([say('a')])], rules: { maxTurns: 0 } })).toThrow(/maxTurns/);
  });
});

describe('Guild handoff on write', () => {
  it('lets a builder keep the turn across several writes with `to`', async () => {
    let i = 0;
    const b: GuildMember = { role: 'builder', allowed: ['write'], act: () => { i++; return { type: 'write', path: `f${i}`, content: 'x', to: i < 3 ? 'builder' : undefined }; } };
    const r = await run([planner([say('go')]), b, reviewer([{ type: 'approve' }])]);
    expect(r.transcript.map((t) => t.role)).toEqual(['planner', 'builder', 'builder', 'builder', 'reviewer']);
    expect(r.reason).toBe('approved');
  });
});
