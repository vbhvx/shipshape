import { requireAuth } from '@/lib/auth/session';
import { apiRoute } from '@/lib/http/handler';
import { isTerminalAgentStatus } from '@/modules/agents/types';
import { getControlTower } from '@/server/agents/runtime';
import { mapServiceErrors, publicRun } from '@/server/agents/http';

const POLL_INTERVAL_MS = 400;
const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_STREAM_DURATION_MS = 280_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const maxDuration = 300;

/**
 * GET /runs/:id/events (SSE). Streams the append-only log from the store,
 * so any instance can serve any run. Resumes after `Last-Event-ID` (the event
 * seq). Sends a `run` frame whenever status or usage changes.
 */
export const GET = apiRoute<{ runId: string }>('agentRuns.events', async (req, { params, log }) => {
  const user = await requireAuth();
  const { runId } = await params;
  const rt = await getControlTower();
  await mapServiceErrors(() => rt.service.getRun(user.id, runId));

  const lastId = Number(req.headers.get('last-event-id') ?? new URL(req.url).searchParams.get('after') ?? 0);
  let cursor = Number.isFinite(lastId) && lastId > 0 ? Math.floor(lastId) : 0;
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: string) => {
        if (!closed) controller.enqueue(encoder.encode(frame));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };
      req.signal.addEventListener('abort', close);
      const startedAt = Date.now();
      let lastBeat = startedAt;
      let lastRunFrame = '';
      try {
        while (!closed) {
          const run = await rt.store.getRun(runId);
          if (!run) break;
          for (const e of await rt.store.listEvents(runId, cursor)) {
            send(`id: ${e.seq}\nevent: event\ndata: ${JSON.stringify(e)}\n\n`);
            cursor = e.seq;
          }
          const frame = JSON.stringify(publicRun(run));
          if (frame !== lastRunFrame) {
            send(`event: run\ndata: ${frame}\n\n`);
            lastRunFrame = frame;
          }
          if (isTerminalAgentStatus(run.status)) {
            // Drain events written just after the terminal transition (run_finished).
            await sleep(POLL_INTERVAL_MS);
            for (const e of await rt.store.listEvents(runId, cursor)) {
              send(`id: ${e.seq}\nevent: event\ndata: ${JSON.stringify(e)}\n\n`);
              cursor = e.seq;
            }
            send(`event: done\ndata: ${JSON.stringify({ status: run.status })}\n\n`);
            break;
          }
          if (Date.now() - startedAt > MAX_STREAM_DURATION_MS) break;
          if (Date.now() - lastBeat >= HEARTBEAT_INTERVAL_MS) {
            send(': heartbeat\n\n');
            lastBeat = Date.now();
          }
          await sleep(POLL_INTERVAL_MS);
        }
      } catch (err) {
        log.error('agentRuns.events.stream_failed', { runId, err });
      } finally {
        close();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}, { fallbackError: 'Failed to stream agent run events' });
