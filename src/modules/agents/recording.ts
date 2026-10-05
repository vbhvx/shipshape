import { hashValue } from './hash';
import { replyFromPayload, requestOf, callName } from './enforcer';
import type { ToolRegistry } from './tools';
import type { AgentCall, AgentReply, RunEvent } from './types';

/**
 * Reads a run's event log back into the calls the agent made and the replies
 * it received. Replay (INV-6) and crash-resume (NFR-2) both serve these
 * recorded replies instead of calling models or tools again.
 */

export interface RecordedCall {
  callId: number;
  kind: string;
  name: string | null;
  requestHash: string;
  reply: AgentReply | null; // null: the call was in flight when the log ends
}

export function recordedCalls(events: RunEvent[]): Map<number, RecordedCall> {
  const calls = new Map<number, RecordedCall>();
  for (const e of events) {
    const callId = Number(e.payload.callId);
    if (e.type === 'call_received' && !calls.has(callId)) {
      calls.set(callId, {
        callId,
        kind: String(e.payload.kind),
        name: (e.payload.name as string | null) ?? null,
        requestHash: String(e.payload.requestHash),
        reply: null,
      });
    } else if (e.type === 'call_replied') {
      const rec = calls.get(callId);
      if (rec && !rec.reply) rec.reply = replyFromPayload(e.payload);
    }
  }
  return calls;
}

export function callRequestHash(call: AgentCall): string {
  return hashValue(requestOf(call));
}

export function matchesRecording(call: AgentCall, rec: RecordedCall): boolean {
  return rec.kind === call.kind && (rec.name ?? null) === (callName(call) ?? null) && rec.requestHash === callRequestHash(call);
}

export interface ResumePlan {
  safe: boolean;
  reason?: string;
  recorded: Map<number, RecordedCall>;
  inFlight: RecordedCall[];
}

/**
 * A run can resume after a worker crash if every call that was in flight is
 * safe to repeat: model calls (no external effect) and idempotent tools. A
 * non-idempotent tool caught mid-flight means we cannot know whether its
 * effect happened, so the run fails cleanly instead (NFR-2).
 */
export function planResume(events: RunEvent[], tools: ToolRegistry): ResumePlan {
  const recorded = recordedCalls(events);
  const inFlight = [...recorded.values()].filter((c) => !c.reply);
  for (const call of inFlight) {
    if (call.kind === 'tool') {
      const def = call.name ? tools.get(call.name) : undefined;
      const started = events.some((e) => e.type === 'tool_call_started' && Number(e.payload.callId) === call.callId);
      if (started && (!def || !def.idempotent)) {
        return { safe: false, reason: `non-idempotent tool '${call.name}' was in flight when the worker was lost`, recorded, inFlight };
      }
    }
  }
  // In-flight calls are re-executed live, so drop them from the recording.
  for (const call of inFlight) recorded.delete(call.callId);
  return { safe: true, recorded, inFlight };
}
