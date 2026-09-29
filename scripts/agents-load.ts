/**
 * Load test for the control tower (blueprint §11: "load test of concurrent
 * runs (measured)"). Runs N agents concurrently across W workers against the
 * store selected by TEST_DATABASE_URL (Postgres) or memory, with the real
 * Kiln driver and a mocked model, then kills K runs mid-call to measure kill
 * latency. Prints a JSON report; nothing leaves the machine.
 *
 *   npx tsx scripts/agents-load.ts [runs=24] [workers=6] [kills=10]
 */
import os from 'os';
import fs from 'fs';
import path from 'path';
import { Kiln } from '../src/modules/kiln';
import { builtinTools } from '../src/modules/agents/builtin-tools';
import { DefaultAgentHost } from '../src/modules/agents/host';
import { ScriptedModelProvider } from '../src/modules/agents/model';
import { AgentRegistry } from '../src/modules/agents/registry';
import { ControlTowerService } from '../src/modules/agents/service';
import { MemoryControlTowerStore } from '../src/modules/agents/store/memory-store';
import type { ControlTowerStore } from '../src/modules/agents/store/types';
import { AgentWorker } from '../src/modules/agents/worker';
import { DEFAULT_BUDGETS } from '../src/modules/agents/budgets';
import { USAGE_TO_BUDGET, type Usage } from '../src/modules/agents/types';

const [N = 24, W = 6, K = 10] = process.argv.slice(2).map(Number);
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};

async function store(): Promise<ControlTowerStore> {
  if (!process.env.TEST_DATABASE_URL) return new MemoryControlTowerStore();
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const { PrismaClient } = await import('../src/generated/prisma/client');
  const { PostgresControlTowerStore } = await import('../src/modules/agents/store/postgres-store');
  return new PostgresControlTowerStore(new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL, max: 30 }) }));
}

async function main() {
  const s = await store();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-load-'));
  const kiln = new Kiln({ root });
  const driver = (await kiln.driver()).name;
  const agents = new AgentRegistry().register({
    name: 'load',
    version: '1.0.0',
    description: 'model call loop',
    program: `export async function run(ctx){ for(let i=0;;i++){ await ctx.model({purpose:'chat',prompt:'step '+i,maxOutputTokens:50}) } }`,
    allowedTools: [],
    approvalRequired: [],
    defaultBudgets: { ...DEFAULT_BUDGETS, maxModelCalls: 8, maxWallMs: 60_000 },
  });
  const model = new ScriptedModelProvider((r) => `ok ${r.prompt}`, { latencyMs: 20 });
  const slowModel = new ScriptedModelProvider((r) => `ok ${r.prompt}`, { latencyMs: 5_000 });
  const host = new DefaultAgentHost(kiln);
  const mk = (id: string, m = model) => new AgentWorker({ store: s, kiln, model: m, tools: builtinTools(), agents, host, workerId: id, killPollMs: 200 });
  const service = new ControlTowerService({ store: s, agents, host });
  const owner = `usr_load_${Date.now()}`;

  // 1. N concurrent runs across W workers.
  const runs = await Promise.all(Array.from({ length: N }, () => service.createRun(owner, { agent: 'load' }).then((r) => r.run)));
  const workers = Array.from({ length: W }, (_, i) => mk(`load_w${i}`));
  const t0 = performance.now();
  await Promise.all(workers.map((w) => w.drain()));
  const wallMs = Math.round(performance.now() - t0);
  const finals = await Promise.all(runs.map((r) => s.getRun(r.id)));
  const durations = finals.map((f) => new Date(f!.endedAt!).getTime() - new Date(f!.startedAt!).getTime());
  const startMs: number[] = [];
  for (const f of finals) {
    const started = (await s.listEvents(f!.id)).find((e) => e.type === 'run_started');
    if (started) startMs.push(Number(started.payload.sandboxStartMs));
  }
  const overBudget = finals.filter((f) =>
    (Object.entries(USAGE_TO_BUDGET) as Array<[keyof Usage, keyof typeof DEFAULT_BUDGETS]>).some(([d, k]) => f!.usage[d] > f!.budgets[k])
  ).length;

  // 2. K kills during an in-flight model call.
  const killLatencies: number[] = [];
  for (let i = 0; i < K; i++) {
    const { run } = await service.createRun(owner, { agent: 'load' });
    const w = mk(`kill_w${i}`, slowModel);
    const done = w.runById(run.id);
    while (!(await s.listEvents(run.id)).some((e) => e.type === 'model_call_started')) await new Promise((r) => setTimeout(r, 10));
    const k0 = performance.now();
    await service.kill(owner, run.id, 'load-test');
    await done;
    killLatencies.push(Math.round(performance.now() - k0));
  }

  // 3. K kills written straight to the store, as another API instance would (no in-process signal):
  //    the worker notices through its poll (killPollMs = 200).
  const remoteKill: number[] = [];
  for (let i = 0; i < K; i++) {
    const { run } = await service.createRun(owner, { agent: 'load' });
    const w = mk(`rkill_w${i}`, slowModel);
    const done = w.runById(run.id);
    while (!(await s.listEvents(run.id)).some((e) => e.type === 'model_call_started')) await new Promise((r) => setTimeout(r, 10));
    const k0 = performance.now();
    await s.requestKill(run.id, 'kill_switch');
    await done;
    remoteKill.push(Math.round(performance.now() - k0));
  }

  const report = {
    at: new Date().toISOString(),
    host: `${os.platform()} ${os.arch()} ${os.cpus().length} cpus`,
    driver,
    store: s.kind,
    concurrentRuns: { runs: N, workers: W, wallMs, statuses: finals.reduce<Record<string, number>>((m, f) => ((m[f!.status] = (m[f!.status] ?? 0) + 1), m), {}), runDurationMs: { p50: pct(durations, 50), p95: pct(durations, 95), max: Math.max(...durations) }, overBudgetRuns: overBudget, modelCalls: model.invocations },
    sandboxStartMs: { p50: pct(startMs, 50), p95: pct(startMs, 95), max: Math.max(...startMs), meaning: 'workspace prepared and sandboxed process spawned; excludes Node start-up inside the sandbox' },
    killLatencyMs: { samples: K, p50: pct(killLatencies, 50), p95: pct(killLatencies, 95), max: Math.max(...killLatencies), meaning: 'kill via the service on the same instance → worker finished (agent process stopped, run finalized)' },
    crossInstanceKillLatencyMs: { samples: K, p50: pct(remoteKill, 50), p95: pct(remoteKill, 95), max: Math.max(...remoteKill), meaning: 'kill row committed by another instance → worker finished; bounded by the 200 ms poll' },
    providerCallsAfterKill: slowModel.log.filter((e) => !e.aborted).length,
  };
  fs.rmSync(root, { recursive: true, force: true });
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

void main();
