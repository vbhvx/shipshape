import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { conflict } from '@/lib/http/errors';
import { getControlTower } from '@/server/agents/runtime';
import { mapServiceErrors, publicRun } from '@/server/agents/http';

/** POST /runs/:id/kill: the kill switch. New calls are refused as soon as this commits. */
export const POST = apiRoute<{ runId: string }>('agentRuns.kill', async (_req, { params, log }) => {
  const user = await requireAuth();
  const { runId } = await params;
  const rt = await getControlTower();
  const { run, killed } = await mapServiceErrors(() => rt.service.kill(user.id, runId, user.id));
  if (!killed) throw conflict(`Run already ended (${run.status})`);
  log.info('agentRuns.killed', { runId });
  return Response.json({ success: true, run: publicRun(run) });
}, { fallbackError: 'Failed to kill agent run' });
