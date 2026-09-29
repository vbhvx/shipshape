import { after } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { badRequest } from '@/lib/http/errors';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { logger } from '@/lib/observability/logger';
import { executeEval, prepareEval } from '@/modules/gauge/harness';
import { getControlTower, inlineWorkerEnabled } from '@/server/agents/runtime';
import { mapServiceErrors } from '@/server/agents/http';

export const maxDuration = 300;

const RunEvalSchema = z.object({ suiteId: z.string().min(1).max(100), agentVersion: z.string().min(1).max(40) }).strict();

/**
 * POST /evals/run: one governed run per case with the case's fixed seed.
 * In development the eval continues after the response (poll GET /evals/:id);
 * otherwise it runs inside this request, bounded by maxDuration.
 */
export const POST = apiRoute('evals.run', async (req) => {
  const user = await requireAuth();
  const body = RunEvalSchema.parse(await readJsonBody(req));
  const rt = await getControlTower();
  if (!rt.agents.list().some((a) => a.version === body.agentVersion)) throw badRequest('Unknown agent version');
  await enforceRateLimit(RateLimits.agentRuns, user.id);
  const deps = { store: rt.store, service: rt.service, worker: rt.worker };
  const evalRun = await mapServiceErrors(() => prepareEval(deps, user.id, body.suiteId, body.agentVersion));
  if (inlineWorkerEnabled()) {
    after(() => executeEval(deps, evalRun).catch((err) => logger.error('evals.execute_failed', { evalRunId: evalRun.id, err })));
    return Response.json({ success: true, evalRun }, { status: 202 });
  }
  return Response.json({ success: true, evalRun: await executeEval(deps, evalRun) }, { status: 201 });
}, { fallbackError: 'Failed to run evaluation' });
