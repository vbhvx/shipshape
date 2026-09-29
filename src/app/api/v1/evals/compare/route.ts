import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { badRequest, notFound } from '@/lib/http/errors';
import { compareEvalRuns } from '@/modules/gauge/harness';
import { getControlTower } from '@/server/agents/runtime';

/** GET /compare?a&b: per-case regression comparison between two eval runs, attributed to agent versions. */
export const GET = apiRoute('evals.compare', async (req) => {
  const user = await requireAuth();
  const url = new URL(req.url);
  const a = url.searchParams.get('a');
  const b = url.searchParams.get('b');
  if (!a || !b) throw badRequest('Query parameters a and b are required');
  const rt = await getControlTower();
  const [ra, rb] = await Promise.all([rt.store.getEvalRun(a), rt.store.getEvalRun(b)]);
  if (!ra || !rb || ra.ownerUserId !== user.id || rb.ownerUserId !== user.id) throw notFound('Evaluation not found');
  return Response.json({ success: true, comparison: compareEvalRuns(ra, rb) });
}, { fallbackError: 'Failed to compare evaluations' });
