import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { getControlTower } from '@/server/agents/runtime';
import { mapServiceErrors } from '@/server/agents/http';

export const maxDuration = 300;

/** POST /runs/:id/replay: re-runs the agent against its recorded replies and reports the determinism check. */
export const POST = apiRoute<{ runId: string }>('agentRuns.replay', async (_req, { params }) => {
  const user = await requireAuth();
  const { runId } = await params;
  const rt = await getControlTower();
  const report = await mapServiceErrors(() => rt.service.replay(user.id, runId));
  return Response.json({ success: true, report });
}, { fallbackError: 'Failed to replay agent run' });
