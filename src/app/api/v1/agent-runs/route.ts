import { after } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { enforceRateLimit, RateLimits } from '@/lib/http/rate-limit';
import { CreateRunSchema } from '@/modules/agents/service';
import { drainInline, getControlTower, inlineWorkerEnabled } from '@/server/agents/runtime';
import { idempotencyKey, mapServiceErrors, publicRun } from '@/server/agents/http';

export const maxDuration = 300;

/** Lists the caller's runs and the agents they can start. */
export const GET = apiRoute('agentRuns.list', async () => {
  const user = await requireAuth();
  const rt = await getControlTower();
  const runs = await rt.service.listRuns(user.id, 100);
  const agents = rt.agents.list().map((a) => ({
    name: a.name,
    version: a.version,
    description: a.description,
    allowedTools: a.allowedTools,
    approvalRequired: a.approvalRequired,
    defaultBudgets: a.defaultBudgets,
  }));
  return Response.json({ success: true, runs: runs.map(publicRun), agents });
}, { fallbackError: 'Failed to list agent runs' });

/** POST /runs: validates budgets against the platform ceiling and queues the run (idempotent with Idempotency-Key). */
export const POST = apiRoute('agentRuns.create', async (req) => {
  const user = await requireAuth();
  const key = idempotencyKey(req);
  const body = CreateRunSchema.parse(await readJsonBody(req, { maxBytes: 300_000 }));
  const rt = await getControlTower();
  // Counted after validation, before anything is queued. A retry with the same
  // Idempotency-Key also counts; it returns the original run without starting another.
  await enforceRateLimit(RateLimits.agentRuns, user.id);
  const { run, created } = await mapServiceErrors(() => rt.service.createRun(user.id, body, { idempotencyKey: key }));
  if (created && inlineWorkerEnabled()) after(() => drainInline());
  return Response.json({ success: true, created, run: publicRun(run) }, { status: created ? 201 : 200 });
}, { fallbackError: 'Failed to create agent run' });
