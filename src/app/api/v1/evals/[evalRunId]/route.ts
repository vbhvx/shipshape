import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { notFound } from '@/lib/http/errors';
import { getControlTower } from '@/server/agents/runtime';

export const GET = apiRoute<{ evalRunId: string }>('evals.get', async (_req, { params }) => {
  const user = await requireAuth();
  const { evalRunId } = await params;
  const rt = await getControlTower();
  const evalRun = await rt.store.getEvalRun(evalRunId);
  if (!evalRun || evalRun.ownerUserId !== user.id) throw notFound('Evaluation not found');
  return Response.json({ success: true, evalRun });
}, { fallbackError: 'Failed to load evaluation' });
