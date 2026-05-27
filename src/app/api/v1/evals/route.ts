import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { ensureBuiltinSuites } from '@/modules/gauge/suites';
import { getControlTower } from '@/server/agents/runtime';

/** Lists the caller's eval suites (seeding the built-in one), their cases, eval runs and the agent versions available. */
export const GET = apiRoute('evals.list', async () => {
  const user = await requireAuth();
  const rt = await getControlTower();
  const suites = await ensureBuiltinSuites(rt.store, user.id);
  const out = await Promise.all(
    suites.map(async (suite) => ({
      suite,
      cases: (await rt.store.listCases(suite.id)).map((c) => ({ id: c.id, name: c.name, scorer: c.scorer, seed: c.seed })),
      runs: await rt.store.listEvalRuns(suite.id),
      versions: rt.agents.list().filter((a) => a.name === suite.agentName).map((a) => a.version),
    }))
  );
  return Response.json({ success: true, suites: out });
}, { fallbackError: 'Failed to list evaluations' });
