import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { kilnDriver } from '../helpers/kiln';

/**
 * Console flow through the real /api/v1 handlers (blueprint §11 "end-to-end
 * console flow"): create → stream → kill / approve → replay → evals →
 * compare → metrics. Auth is mocked to switch between two users; storage is
 * the in-memory store (no DATABASE_URL); agents run in Kiln.
 */

vi.setConfig({ testTimeout: 120_000 });
process.env.AGENT_INLINE_WORKER = '0';

let currentUser = 'usr_api_alice';
vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/session')>();
  return {
    ...actual,
    requireAuth: vi.fn(async () => ({ id: currentUser, email: `${currentUser}@example.test`, name: currentUser, createdAt: '', updatedAt: '' })),
  };
});

const runsRoute = await import('@/app/api/v1/agent-runs/route');
const runRoute = await import('@/app/api/v1/agent-runs/[runId]/route');
const eventsRoute = await import('@/app/api/v1/agent-runs/[runId]/events/route');
const killRoute = await import('@/app/api/v1/agent-runs/[runId]/kill/route');
const approveRoute = await import('@/app/api/v1/agent-runs/[runId]/approve/route');
const replayRoute = await import('@/app/api/v1/agent-runs/[runId]/replay/route');
const evalsRoute = await import('@/app/api/v1/evals/route');
const evalRunRoute = await import('@/app/api/v1/evals/run/route');
const compareRoute = await import('@/app/api/v1/evals/compare/route');
const metricsRoute = await import('@/app/api/v1/control-tower/metrics/route');
const { getControlTower } = await import('@/server/agents/runtime');

const ctx = <P>(params: P) => ({ params: Promise.resolve(params) });
const req = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://localhost${path}`, {
    method: init.method ?? 'GET',
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

async function createRun(body: unknown, headers: Record<string, string> = {}) {
  const res = await runsRoute.POST(req('/api/v1/agent-runs', { method: 'POST', body, headers }), ctx({}));
  return { status: res.status, body: await res.json() };
}

describe.skipIf(!kilnDriver)('Control tower API', () => {
  beforeAll(() => {
    currentUser = 'usr_api_alice';
  });

  it('lists the agent catalog', async () => {
    const body = await (await runsRoute.GET(req('/api/v1/agent-runs'), ctx({}))).json();
    expect(body.agents.map((a: { name: string; version: string }) => `${a.name}@${a.version}`)).toEqual(
      expect.arrayContaining(['shipshape-builder@1.0.0', 'shipshape-builder@1.1.0', 'demo-looper@1.0.0', 'demo-publisher@1.0.0'])
    );
  });

  it('rejects budgets above the platform ceiling and unknown agents', async () => {
    expect((await createRun({ agent: 'demo-looper', budgets: { maxTokens: 10_000_000 } })).status).toBe(400);
    expect((await createRun({ agent: 'demo-looper', budgets: { maxWallMs: 0 } })).status).toBe(400);
    expect((await createRun({ agent: 'nope' })).status).toBe(400);
  });

  it('is idempotent on Idempotency-Key', async () => {
    const headers = { 'idempotency-key': `key-${Date.now()}` };
    const a = await createRun({ agent: 'demo-looper' }, headers);
    const b = await createRun({ agent: 'demo-looper' }, headers);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.run.id).toBe(a.body.run.id);
    expect((await createRun({ agent: 'demo-looper', seed: 9 }, headers)).status).toBe(409);
  });

  it('runs a runaway agent to its budget and streams the events over SSE', async () => {
    const { body } = await createRun({ agent: 'demo-looper', budgets: { maxModelCalls: 3 } });
    const rt = await getControlTower();
    await rt.worker.runById(body.run.id);
    const res = await eventsRoute.GET(req(`/api/v1/agent-runs/${body.run.id}/events`), ctx({ runId: body.run.id }));
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const text = await res.text();
    expect(text).toContain('event: done');
    expect(text).toContain('"BUDGET_EXCEEDED"');
    expect(text).toContain('budget_exceeded');
    const resumed = await (await eventsRoute.GET(req(`/api/v1/agent-runs/${body.run.id}/events`, { headers: { 'last-event-id': '5' } }), ctx({ runId: body.run.id }))).text();
    expect(resumed).not.toMatch(/^id: [1-5]$/m);

    const detail = await (await runRoute.GET(req(`/api/v1/agent-runs/${body.run.id}`), ctx({ runId: body.run.id }))).json();
    expect(detail.run.stopReason).toBe('budget:modelCalls');
    expect(detail.run.remaining.modelCalls).toBe(0);
    expect(detail.run.leaseOwner).toBeUndefined();
    const modelSpans = detail.trace.filter((s: { kind: string }) => s.kind === 'model');
    expect(modelSpans.filter((s: { status: string }) => s.status === 'ok')).toHaveLength(3);
    expect(modelSpans.filter((s: { attributes: { rejected?: string } }) => s.attributes.rejected === 'BUDGET_EXCEEDED')).toHaveLength(1);
  });

  it('kills a queued run, and a second kill is a conflict', async () => {
    const { body } = await createRun({ agent: 'demo-looper' });
    const first = await killRoute.POST(req(`/x`, { method: 'POST' }), ctx({ runId: body.run.id }));
    expect(first.status).toBe(200);
    expect((await first.json()).run.status).toBe('KILLED');
    expect((await killRoute.POST(req(`/x`, { method: 'POST' }), ctx({ runId: body.run.id }))).status).toBe(409);
  });

  it('approves a gated publish through the API, then replays the run deterministically', async () => {
    const { body } = await createRun({ agent: 'demo-publisher', input: { notes: 'first release' } });
    const rt = await getControlTower();
    const done = rt.worker.runById(body.run.id);
    let approvalId: string | undefined;
    for (let i = 0; i < 200 && !approvalId; i++) {
      const d = await (await runRoute.GET(req('/x'), ctx({ runId: body.run.id }))).json();
      approvalId = d.approvals.find((a: { status: string }) => a.status === 'pending')?.id;
      if (!approvalId) await new Promise((r) => setTimeout(r, 50));
    }
    const decided = await approveRoute.POST(req('/x', { method: 'POST', body: { approvalId, decision: 'approved' } }), ctx({ runId: body.run.id }));
    expect(decided.status).toBe(200);
    expect((await done)!.status).toBe('SUCCEEDED');
    const replay = await (await replayRoute.POST(req('/x', { method: 'POST' }), ctx({ runId: body.run.id }))).json();
    expect(replay.report).toMatchObject({ deterministic: true, chainValid: true, liveCallsMade: 0 });
  });

  it("hides one user's runs from another (same 404 as a missing run)", async () => {
    const { body } = await createRun({ agent: 'demo-looper' });
    currentUser = 'usr_api_mallory';
    try {
      expect((await runRoute.GET(req('/x'), ctx({ runId: body.run.id }))).status).toBe(404);
      expect((await runRoute.GET(req('/x'), ctx({ runId: 'arun_missing' }))).status).toBe(404);
      expect((await killRoute.POST(req('/x', { method: 'POST' }), ctx({ runId: body.run.id }))).status).toBe(404);
      expect((await eventsRoute.GET(req('/x'), ctx({ runId: body.run.id }))).status).toBe(404);
      const list = await (await runsRoute.GET(req('/x'), ctx({}))).json();
      expect(list.runs).toHaveLength(0);
    } finally {
      currentUser = 'usr_api_alice';
    }
  });

  it('runs evals for two versions, compares them, and reports metrics', async () => {
    const listed = await (await evalsRoute.GET(req('/api/v1/evals'), ctx({}))).json();
    const suite = listed.suites[0];
    expect(suite.suite.name).toBe('shipshape-repair');
    expect(suite.versions.sort()).toEqual(['1.0.0', '1.1.0']);
    const run = async (agentVersion: string) =>
      (await (await evalRunRoute.POST(req('/x', { method: 'POST', body: { suiteId: suite.suite.id, agentVersion } }), ctx({}))).json()).evalRun;
    const a = await run('1.0.0');
    const b = await run('1.1.0');
    expect(a.status).toBe('completed');
    const cmp = await (await compareRoute.GET(req(`/api/v1/evals/compare?a=${a.id}&b=${b.id}`), ctx({}))).json();
    expect(cmp.comparison.comparable).toBe(true);
    expect(cmp.comparison.improvements.length).toBe(2);

    const m = await (await metricsRoute.GET(req('/x'), ctx({}))).json();
    expect(m.metrics.runsByOutcome.SUCCEEDED).toBeGreaterThanOrEqual(10);
    expect(m.metrics.budgetBreaches.modelCalls).toBeGreaterThanOrEqual(1);
    expect(m.evalTrend[0].points.map((p: { agentVersion: string }) => p.agentVersion)).toEqual(['1.0.0', '1.1.0']);
  });
});
