/**
 * Durable control-tower worker: `npm run agents:worker`.
 *
 * Polls the agent_runs queue, recovers runs whose worker lease expired, and
 * executes queued runs through the enforcer. Run one or more of these next
 * to the web app; leases make concurrent workers safe. Stops on SIGINT/SIGTERM
 * after the current run (a killed worker's run is recovered by another).
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

async function main() {
  const { getControlTower, drainOnce } = await import('../src/server/agents/runtime');
  const rt = await getControlTower();
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stopping = true));
  const idleMs = Number(process.env.AGENT_WORKER_IDLE_MS ?? 1000);
  console.log(`[agent-worker] ${rt.worker.workerId} started (store: ${rt.store.kind})`);
  // Retention: ended runs (and their append-only events, via the trigger's purge path) are kept this long.
  const retentionDays = Number(process.env.AGENT_RETENTION_DAYS ?? 30);
  let lastPurge = 0;
  while (!stopping) {
    if (Date.now() - lastPurge > 3_600_000) {
      lastPurge = Date.now();
      const removed = await rt.store.purgeRunsEndedBefore(new Date(Date.now() - retentionDays * 86_400_000)).catch(() => 0);
      if (removed) console.log(`[agent-worker] retention purged ${removed} run(s) older than ${retentionDays} days`);
    }
    const n = await drainOnce(rt).catch((err) => {
      console.error('[agent-worker] drain failed', err);
      return 0;
    });
    if (n === 0) await new Promise((r) => setTimeout(r, idleMs));
  }
  console.log('[agent-worker] stopped');
  process.exit(0);
}

void main();
