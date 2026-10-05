import { decisionsFromEvents } from './enforcer';
import { decisionKey, decisionsHash, eventHash, hashValue } from './hash';
import type { AgentHost } from './host';
import { callRequestHash, matchesRecording, recordedCalls } from './recording';
import { callName } from './enforcer';
import type { AgentRegistry } from './registry';
import type { ControlTowerStore } from './store/types';
import type { RunEvent } from './types';

/**
 * Replay (FR-5, INV-6): re-runs the agent program against its recorded
 * replies. No model or tool is called: every request the agent makes is
 * checked against the recorded request hash and answered from the log.
 * The run is deterministic when the replayed decisions and result hash
 * equal the recorded ones.
 */

export interface ReplayReport {
  runId: string;
  status: string;
  chainValid: boolean;
  deterministic: boolean;
  recordedDecisions: number;
  replayedDecisions: number;
  recordedDecisionsHash: string;
  replayedDecisionsHash: string;
  recordedResultHash: string | null;
  replayedResultHash: string | null;
  divergence: { callId: number; reason: string } | null;
  liveCallsMade: 0;
}

export function verifyEventChain(events: RunEvent[]): boolean {
  let prev = '';
  for (const e of events) {
    if (e.prevHash !== prev || eventHash(prev, e.seq, e.type, e.payload) !== e.hash) return false;
    prev = e.hash;
  }
  return true;
}

export async function replayRun(
  runId: string,
  deps: { store: ControlTowerStore; agents: AgentRegistry; host: AgentHost; timeoutMs?: number }
): Promise<ReplayReport> {
  const run = await deps.store.getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);
  const def = deps.agents.get(run.agentName, run.agentVersion);
  if (!def) throw new Error(`Agent ${run.agentName}@${run.agentVersion} is not registered`);

  const events = await deps.store.listEvents(runId);
  const recorded = recordedCalls(events);
  const recordedDecisions = decisionsFromEvents(events);
  const replayed: string[] = [];
  let divergence: ReplayReport['divergence'] = null;
  let endedAsRecorded = false;

  // Replay gets the run's wall budget plus slack; it makes no live calls so it should be fast.
  const session = await deps.host.start(def, {
    runId: `${runId}_replay`,
    input: run.input,
    seed: run.seed,
    budgets: { ...run.budgets, maxWallMs: deps.timeoutMs ?? Math.min(run.budgets.maxWallMs + 5_000, 120_000) },
  });

  session.onCall((call) => {
    const rec = recorded.get(call.callId);
    if (!rec) {
      // The original run stopped before making this call (kill, budget, failure).
      endedAsRecorded = true;
      session.kill('replay reached the end of the recording');
      return;
    }
    replayed.push(decisionKey({ kind: call.kind, name: callName(call), requestHash: callRequestHash(call) }));
    if (!matchesRecording(call, rec)) {
      divergence = { callId: call.callId, reason: `request differs from recording (${rec.kind}:${rec.name ?? ''})` };
      session.kill('replay diverged');
      return;
    }
    if (!rec.reply) {
      endedAsRecorded = true; // in flight when the original run stopped
      session.kill('replay reached an unanswered call');
      return;
    }
    session.reply(call.callId, rec.reply);
  });

  const outcome = await session.done;
  const replayedResultHash = outcome.type === 'result' ? hashValue(outcome.value) : null;
  const recordedResultHash = run.status === 'SUCCEEDED' ? run.resultHash : null;
  const recordedDecisionsHash = decisionsHash(recordedDecisions, recordedResultHash);
  const replayedDecisionsHash = decisionsHash(replayed, replayedResultHash);

  let deterministic = !divergence && recordedDecisionsHash === replayedDecisionsHash;
  if (run.status === 'SUCCEEDED' && run.decisionsHash) {
    deterministic = deterministic && run.decisionsHash === replayedDecisionsHash;
  }
  if (!divergence && !deterministic && run.status !== 'SUCCEEDED' && endedAsRecorded) {
    deterministic = replayed.length === recordedDecisions.length && replayed.every((d, i) => d === recordedDecisions[i]);
  }

  return {
    runId,
    status: run.status,
    chainValid: verifyEventChain(events),
    deterministic,
    recordedDecisions: recordedDecisions.length,
    replayedDecisions: replayed.length,
    recordedDecisionsHash,
    replayedDecisionsHash,
    recordedResultHash,
    replayedResultHash,
    divergence,
    liveCallsMade: 0,
  };
}
