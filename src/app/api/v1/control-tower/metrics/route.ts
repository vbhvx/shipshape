import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { computeMetrics } from '@/modules/gauge/metrics';
import { getControlTower } from '@/server/agents/runtime';

/** Runs by outcome, budget breaches, kill latency, sandbox start time, spend, and eval score trend. */
export const GET = apiRoute('controlTower.metrics', async () => {
  const user = await requireAuth();
  const rt = await getControlTower();
  const metrics = await computeMetrics(rt.store, user.id);
  const suites = await rt.store.listSuites(user.id);
  const evalTrend = await Promise.all(
    suites.map(async (s) => ({
      suite: s.name,
      points: (await rt.store.listEvalRuns(s.id))
        .filter((r) => r.status === 'completed')
        .reverse()
        .map((r) => ({ id: r.id, agentVersion: r.agentVersion, score: r.score, at: r.finishedAt })),
    }))
  );
  return Response.json({ success: true, metrics, evalTrend });
}, { fallbackError: 'Failed to compute metrics' });
