import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { buildTrace } from '@/modules/gauge/trace';
import { getControlTower } from '@/server/agents/runtime';
import { mapServiceErrors, publicRun } from '@/server/agents/http';

/** GET /runs/:id: the run, its event log, approvals, tool calls, artifacts (metadata) and trace. */
export const GET = apiRoute<{ runId: string }>('agentRuns.get', async (_req, { params }) => {
  const user = await requireAuth();
  const { runId } = await params;
  const rt = await getControlTower();
  const run = await mapServiceErrors(() => rt.service.getRun(user.id, runId));
  const [events, approvals, toolCalls, artifacts] = await Promise.all([
    rt.store.listEvents(runId),
    rt.store.listApprovals(runId),
    rt.store.listToolCalls(runId),
    rt.store.listArtifacts(runId),
  ]);
  return Response.json({
    success: true,
    run: publicRun(run),
    events,
    approvals,
    toolCalls,
    artifacts: artifacts.map(({ content: _c, ...meta }) => meta),
    trace: buildTrace(run, events),
  });
}, { fallbackError: 'Failed to load agent run' });
