import { z } from 'zod';
import { requireAuth } from '@/lib/auth/session';
import { apiRoute, readJsonBody } from '@/lib/http/handler';
import { getControlTower } from '@/server/agents/runtime';
import { mapServiceErrors } from '@/server/agents/http';

const ApproveSchema = z.object({ approvalId: z.string().min(1).max(100), decision: z.enum(['approved', 'denied']) }).strict();

/** POST /runs/:id/approve: decide a pending approval for a gated tool call (INV-8). */
export const POST = apiRoute<{ runId: string }>('agentRuns.approve', async (req, { params }) => {
  const user = await requireAuth();
  const { runId } = await params;
  const body = ApproveSchema.parse(await readJsonBody(req));
  const rt = await getControlTower();
  const approval = await mapServiceErrors(() => rt.service.decideApproval(user.id, runId, body.approvalId, body.decision, user.id));
  return Response.json({ success: true, approval });
}, { fallbackError: 'Failed to record approval' });
