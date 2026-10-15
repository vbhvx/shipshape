import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Kiln } from '@/modules/kiln';
import { builtinTools } from '@/modules/agents/builtin-tools';
import { defaultAgentRegistry } from '@/modules/agents/catalog';
import { DefaultAgentHost } from '@/modules/agents/host';
import { ControlTowerService } from '@/modules/agents/service';
import { ShipshapeDeterministicModel } from '@/modules/agents/shipshape-model';
import { AgentWorker } from '@/modules/agents/worker';
import { prooflineVerifyTool } from '@/modules/proofline';
import { compareEvalRuns, runEval } from '@/modules/gauge/harness';
import { ensureBuiltinSuites } from '@/modules/gauge/suites';
import { computeMetrics } from '@/modules/gauge/metrics';
import { buildTrace } from '@/modules/gauge/trace';
import { kilnDriver } from '../helpers/kiln';
import { storeFactories } from '../helpers/control-tower';

/**
 * Slice 6 + 7 end to end: Shipshape's generate → Proofline → repair loop as
 * the first real governed agent, evaluated by Gauge across two versions.
 * The model is Shipshape's deterministic engine (no LLM, no network).
 */

vi.setConfig({ testTimeout: 120_000 });
const factories = await storeFactories();

describe.skipIf(!kilnDriver).each(factories)('Shipshape builder agent + Gauge (%s store)', (_kind, makeStore) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-agent-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  async function setup() {
    const store = await makeStore();
    const kiln = new Kiln({ root, driver: kilnDriver! });
    const agents = defaultAgentRegistry();
    const host = new DefaultAgentHost(kiln);
    const worker = new AgentWorker({ store, kiln, model: new ShipshapeDeterministicModel(), tools: builtinTools([prooflineVerifyTool]), agents, host, killPollMs: 100 });
    const service = new ControlTowerService({ store, agents, host });
    const owner = `usr_eval_${Math.random().toString(36).slice(2)}`;
    return { store, worker, service, owner };
  }

  it.each([
    ['1.0.0', null, true, 1],
    ['1.0.0', 'json_trailing_comma', true, 2],
    ['1.0.0', 'tsx_syntax', false, 3],
    ['1.1.0', 'tsx_syntax', true, 2],
    ['1.1.0', 'failing_test', true, 2],
    ['1.1.0', 'unrepairable', false, 3],
  ])('v%s with fault %s → passed=%s after %i attempt(s)', async (version, fault, passed, attempts) => {
    const { store, worker, service, owner } = await setup();
    const { run } = await service.createRun(owner, { agent: 'shipshape-builder', version, input: { prompt: 'A task tracker with due dates', name: 'Tasks', fault, baselineVersion: 'v7' } });
    const final = (await worker.runById(run.id))!;
    expect(final.status).toBe('SUCCEEDED');
    expect(final.result).toMatchObject({ passed, attempts });
    if (!passed) expect((final.result as { keptLastGood: string }).keptLastGood).toBe('v7'); // last working version kept
    expect(final.usage.attempts).toBe(attempts);
    expect(final.usage.attempts).toBeLessThanOrEqual(final.budgets.maxAttempts);
    const trace = buildTrace(final, await store.listEvents(run.id));
    expect(trace.filter((s) => s.kind === 'tool' && s.name === 'tool proofline.verify')).toHaveLength(attempts);
    if (passed) expect((await store.listArtifacts(run.id)).map((a) => a.path)).toEqual(['app/manifest.json']);
  });

  it('caps the repair loop at the attempts budget the run was given', async () => {
    const { worker, service, owner } = await setup();
    const { run } = await service.createRun(owner, { agent: 'shipshape-builder', version: '1.0.0', input: { prompt: 'notes app', fault: 'unrepairable' }, budgets: { maxAttempts: 2 } });
    const final = (await worker.runById(run.id))!;
    expect(final.result).toMatchObject({ passed: false, attempts: 2 });
  });

  it('evaluates two versions on the same cases, attributes the change, and repeats stably (FR-6, INV-7)', async () => {
    const { store, worker, service, owner } = await setup();
    const [suite] = await ensureBuiltinSuites(store, owner);
    const deps = { store, service, worker };
    const v10 = await runEval(deps, owner, suite.id, '1.0.0');
    const v11 = await runEval(deps, owner, suite.id, '1.1.0');
    expect(v10.status).toBe('completed');
    expect(v11.score!).toBeGreaterThan(v10.score!);

    const cmp = compareEvalRuns(v10, v11);
    expect(cmp.comparable).toBe(true);
    expect(cmp.improvements.sort()).toEqual(['TSX syntax error', 'failing generated test']);
    expect(cmp.regressions).toEqual([]);

    const again = await runEval(deps, owner, suite.id, '1.1.0');
    expect(again.casesHash).toBe(v11.casesHash);
    expect(again.details.map((d) => [d.caseName, d.score, d.resultHash])).toEqual(v11.details.map((d) => [d.caseName, d.score, d.resultHash]));
    expect(compareEvalRuns(v11, again).cases.every((c) => c.change === 'same' && !c.resultChanged)).toBe(true);

    const metrics = await computeMetrics(store, owner);
    expect(metrics.runsByOutcome.SUCCEEDED).toBe(15);
    expect(metrics.sandboxStartMs.samples).toBe(15);
  });
});
