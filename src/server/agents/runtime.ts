import { logger } from '@/lib/observability/logger';
import { Kiln } from '@/modules/kiln';
import { builtinTools } from '@/modules/agents/builtin-tools';
import { defaultAgentRegistry } from '@/modules/agents/catalog';
import { DefaultAgentHost } from '@/modules/agents/host';
import { ControlTowerService } from '@/modules/agents/service';
import { ShipshapeDeterministicModel } from '@/modules/agents/shipshape-model';
import { MemoryControlTowerStore } from '@/modules/agents/store/memory-store';
import type { ControlTowerStore } from '@/modules/agents/store/types';
import { AgentWorker } from '@/modules/agents/worker';
import { prooflineVerifyTool } from '@/modules/proofline';

/**
 * Wires the control tower for this process.
 *
 * Storage: Postgres when DATABASE_URL is set; otherwise an in-memory store,
 * which production refuses (same rule as the main storage facade).
 *
 * Execution: the agent_runs table is the queue. The durable path is the
 * worker process (`npm run agents:worker`), which claims QUEUED runs and
 * recovers runs whose lease expired. In development, or when
 * AGENT_INLINE_WORKER=1, the API also drains the queue in-process after it
 * responds; a run stranded by a frozen or killed function is recovered by
 * any worker once its lease expires, so nothing is lost silently.
 */

export interface ControlTowerRuntime {
  store: ControlTowerStore;
  kiln: Kiln;
  worker: AgentWorker;
  service: ControlTowerService;
  agents: ReturnType<typeof defaultAgentRegistry>;
}

const globalRef = globalThis as unknown as { __controlTower?: ControlTowerRuntime; __controlTowerDraining?: boolean };

async function createStore(): Promise<ControlTowerStore> {
  if (process.env.DATABASE_URL) {
    const { PostgresControlTowerStore } = await import('@/modules/agents/store/postgres-store');
    return new PostgresControlTowerStore();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required for the control tower in production');
  }
  return new MemoryControlTowerStore();
}

let creating: Promise<ControlTowerRuntime> | null = null;

export function getControlTower(): Promise<ControlTowerRuntime> {
  if (globalRef.__controlTower) return Promise.resolve(globalRef.__controlTower);
  creating ??= (async () => {
    const store = await createStore();
    const kiln = new Kiln();
    const agents = defaultAgentRegistry();
    const host = new DefaultAgentHost(kiln);
    const worker = new AgentWorker({
      store,
      kiln,
      model: new ShipshapeDeterministicModel(),
      tools: builtinTools([prooflineVerifyTool]),
      agents,
      host,
      leaseMs: 15_000,
    });
    const service = new ControlTowerService({ store, agents, host });
    globalRef.__controlTower = { store, kiln, worker, service, agents };
    return globalRef.__controlTower;
  })();
  return creating;
}

export function inlineWorkerEnabled(): boolean {
  if (process.env.AGENT_INLINE_WORKER === '1') return true;
  if (process.env.AGENT_INLINE_WORKER === '0') return false;
  return process.env.NODE_ENV !== 'production';
}

/** One pass: recover expired leases, then run queued work until the queue is empty. */
export async function drainOnce(rt: ControlTowerRuntime): Promise<number> {
  let n = 0;
  while (await rt.worker.recoverOne()) n++;
  while (await rt.worker.runNext()) n++;
  return n;
}

/** In-process drain used after API responses (single-flight per process). */
export async function drainInline(): Promise<void> {
  if (globalRef.__controlTowerDraining) return;
  globalRef.__controlTowerDraining = true;
  try {
    await drainOnce(await getControlTower());
  } catch (err) {
    logger.error('agents.inline_drain_failed', { err });
  } finally {
    globalRef.__controlTowerDraining = false;
  }
}
