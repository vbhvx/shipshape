import { describe, it, expect } from 'vitest';
import { exactScore, isSubset, jsonSubsetScore, rubricScore, testPassRateScore } from '@/modules/gauge/scorers';
import { compareEvalRuns } from '@/modules/gauge/harness';
import { buildTrace } from '@/modules/gauge/trace';
import { ScriptedModelProvider } from '@/modules/agents/model';
import type { EvalRun } from '@/modules/gauge/types';
import type { AgentRun, RunEvent } from '@/modules/agents/types';
import { EMPTY_USAGE } from '@/modules/agents/types';
import { DEFAULT_BUDGETS } from '@/modules/agents/budgets';

describe('Gauge scorers', () => {
  it('exact match uses canonical JSON (key order does not matter)', () => {
    expect(exactScore({ status: 'SUCCEEDED', result: { a: 1, b: 2 }, expected: { b: 2, a: 1 } }).score).toBe(1);
    expect(exactScore({ status: 'SUCCEEDED', result: { a: 1 }, expected: { a: 2 } }).score).toBe(0);
    expect(exactScore({ status: 'FAILED', result: { a: 1 }, expected: { a: 1 } }).score).toBe(0);
  });

  it('json_subset scores the fraction of expected fields that match', () => {
    expect(isSubset({ a: [1, { b: 2 }] }, { a: [1, { b: 2, c: 3 }], d: 4 })).toBe(true);
    expect(isSubset({ a: [1] }, { a: [1, 2] })).toBe(false);
    const s = jsonSubsetScore({ status: 'SUCCEEDED', result: { passed: true, attempts: 2 }, expected: { passed: true, attempts: 1 } });
    expect(s.score).toBe(0.5);
    expect(s.notes).toContain('attempts');
  });

  it('test_pass_rate reads Proofline test counts from the result', () => {
    expect(testPassRateScore({ status: 'SUCCEEDED', result: { verification: { tests: { passed: 2, total: 3 } } }, expected: null }).score).toBeCloseTo(2 / 3);
    expect(testPassRateScore({ status: 'SUCCEEDED', result: {}, expected: null }).score).toBe(0);
  });

  it('rubric scoring uses a grader model (mocked) and clamps its score', async () => {
    const grader = new ScriptedModelProvider((req) => (req.prompt.includes('"good"') ? '{"score": 1.7, "reason": "great"}' : 'not json'));
    expect((await rubricScore({ status: 'SUCCEEDED', result: 'good', expected: null, rubric: 'is it good' }, grader, AbortSignal.timeout(1000))).score).toBe(1);
    expect((await rubricScore({ status: 'SUCCEEDED', result: 'bad', expected: null, rubric: 'is it good' }, grader, AbortSignal.timeout(1000))).score).toBe(0);
  });
});

describe('Gauge regression comparison (INV-7)', () => {
  const evalRun = (id: string, version: string, scores: number[], casesHash = 'h1'): EvalRun => ({
    id,
    suiteId: 's1',
    ownerUserId: 'u',
    agentVersion: version,
    status: 'completed',
    casesHash,
    score: scores.reduce((a, b) => a + b, 0) / scores.length,
    details: scores.map((score, i) => ({ caseId: `c${i}`, caseName: `case ${i}`, runId: `r${i}`, status: 'SUCCEEDED', score, scorer: 'exact', scorerVersion: '1', resultHash: `${version}${score}`, notes: '', usage: EMPTY_USAGE })),
    createdAt: '',
    finishedAt: '',
  });

  it('attributes per-case improvements and regressions to the two versions', () => {
    const c = compareEvalRuns(evalRun('a', '1.0.0', [1, 0, 1]), evalRun('b', '1.1.0', [1, 1, 0]));
    expect(c.comparable).toBe(true);
    expect(c.improvements).toEqual(['case 1']);
    expect(c.regressions).toEqual(['case 2']);
    expect(c.a.agentVersion).toBe('1.0.0');
    expect(c.b.agentVersion).toBe('1.1.0');
  });

  it('refuses to compare runs made against different cases, seeds or scorers', () => {
    const c = compareEvalRuns(evalRun('a', '1.0.0', [1]), evalRun('b', '1.1.0', [1], 'h2'));
    expect(c.comparable).toBe(false);
    expect(c.delta).toBeNull();
  });
});

describe('Gauge traces', () => {
  it('derives model and tool spans from the event log', () => {
    const run: AgentRun = {
      id: 'r1', ownerUserId: 'u', agentName: 'a', agentVersion: '1', status: 'SUCCEEDED', idempotencyKey: null, requestHash: '', input: null, seed: 0,
      budgets: DEFAULT_BUDGETS, usage: EMPTY_USAGE, eventSeq: 4, lastEventHash: '', result: null, resultHash: null, decisionsHash: null, stopReason: null,
      errorMessage: null, leaseOwner: null, leaseExpiresAt: null, resumeCount: 0, killRequestedAt: null, evalRunId: null, evalCaseId: null,
      createdAt: '2026-01-01T00:00:00.000Z', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:00:01.000Z',
    };
    const ev = (seq: number, type: string, payload: Record<string, unknown>, ms: number): RunEvent => ({ runId: 'r1', seq, type, payload, prevHash: '', hash: '', createdAt: new Date(Date.parse(run.startedAt!) + ms).toISOString() });
    const spans = buildTrace(run, [
      ev(1, 'model_call_started', { callId: 1, provider: 'p' }, 10),
      ev(2, 'model_call_completed', { callId: 1, usage: { inputTokens: 3, outputTokens: 4 } }, 110),
      ev(3, 'tool_call_started', { callId: 2, tool: 'kiln.exec' }, 120),
      ev(4, 'tool_call_failed', { callId: 2, code: 'TOOL_TIMEOUT' }, 220),
    ]);
    expect(spans.map((s) => [s.kind, s.status, s.endMs! - s.startMs])).toEqual([
      ['run', 'ok', 1000],
      ['model', 'ok', 100],
      ['tool', 'error', 100],
    ]);
  });
});
