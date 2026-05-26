import type { AgentRun, RunEvent } from '../agents/types';

/**
 * Traces (blueprint §12): model and tool spans per run, derived from the
 * event log rather than collected separately, so the trace can never
 * disagree with what was recorded. The shape follows OpenTelemetry span
 * fields loosely (name, start, end, attributes, status) for easy export.
 */

export interface Span {
  spanId: string;
  parentId: string | null;
  name: string;
  kind: 'run' | 'model' | 'tool' | 'approval' | 'attempt';
  startMs: number;
  endMs: number | null;
  status: 'ok' | 'error' | 'open';
  attributes: Record<string, unknown>;
}

export function buildTrace(run: AgentRun, events: RunEvent[]): Span[] {
  const t = (e: RunEvent) => new Date(e.createdAt).getTime();
  const runStart = run.startedAt ? new Date(run.startedAt).getTime() : events[0] ? t(events[0]) : Date.now();
  const root: Span = {
    spanId: run.id,
    parentId: null,
    name: `${run.agentName}@${run.agentVersion}`,
    kind: 'run',
    startMs: runStart,
    endMs: run.endedAt ? new Date(run.endedAt).getTime() : null,
    status: run.status === 'SUCCEEDED' ? 'ok' : run.endedAt ? 'error' : 'open',
    attributes: { status: run.status, stopReason: run.stopReason, ...run.usage },
  };
  const spans: Span[] = [root];
  const open = new Map<string, Span>();

  for (const e of events) {
    const callId = e.payload.callId;
    const key = (kind: string) => `${kind}:${callId}`;
    switch (e.type) {
      case 'model_call_started': {
        const s: Span = { spanId: `${run.id}:m${callId}`, parentId: run.id, name: `model ${e.payload.provider}`, kind: 'model', startMs: t(e), endMs: null, status: 'open', attributes: { reservedTokens: e.payload.reservedTokens } };
        open.set(key('model'), s);
        spans.push(s);
        break;
      }
      case 'model_call_completed':
      case 'model_call_failed':
      case 'model_call_aborted':
      case 'model_call_rejected': {
        const s = open.get(key('model'));
        if (s) {
          s.endMs = t(e);
          if (e.type === 'model_call_rejected') s.attributes.rejected = e.payload.code;
          s.status = e.type === 'model_call_completed' ? 'ok' : 'error';
          Object.assign(s.attributes, { usage: e.payload.usage, costMicroUsd: e.payload.costMicroUsd, providerAttempts: e.payload.providerAttempts });
        }
        break;
      }
      case 'tool_call_started': {
        const s: Span = { spanId: `${run.id}:t${callId}`, parentId: run.id, name: `tool ${e.payload.tool}`, kind: 'tool', startMs: t(e), endMs: null, status: 'open', attributes: { argsHash: e.payload.argsHash, costMicroUsd: e.payload.costMicroUsd } };
        open.set(key('tool'), s);
        spans.push(s);
        break;
      }
      case 'tool_call_completed':
      case 'tool_call_failed':
      case 'tool_call_rejected': {
        const s = open.get(key('tool'));
        if (s) {
          s.endMs = t(e);
          s.status = e.type === 'tool_call_completed' ? 'ok' : 'error';
          s.attributes.durationMs = e.payload.durationMs;
          if (e.payload.code) s.attributes.code = e.payload.code;
        }
        break;
      }
      case 'approval_requested': {
        const s: Span = { spanId: `${run.id}:a${callId}`, parentId: run.id, name: `approval ${e.payload.tool}`, kind: 'approval', startMs: t(e), endMs: null, status: 'open', attributes: {} };
        open.set(key('approval'), s);
        spans.push(s);
        break;
      }
      case 'approval_decided': {
        const s = open.get(key('approval'));
        if (s) {
          s.endMs = t(e);
          s.status = e.payload.decision === 'approved' ? 'ok' : 'error';
          s.attributes.decision = e.payload.decision;
        }
        break;
      }
      case 'attempt_started':
        spans.push({ spanId: `${run.id}:n${callId}`, parentId: run.id, name: `attempt ${e.payload.attempt}/${e.payload.max}`, kind: 'attempt', startMs: t(e), endMs: t(e), status: 'ok', attributes: {} });
        break;
    }
  }
  return spans;
}
