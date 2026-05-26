import { newId } from '@/lib/ids';
import { hashValue } from '../agents/hash';
import type { AgentModelProvider } from '../agents/model';
import type { ControlTowerService } from '../agents/service';
import type { ControlTowerStore } from '../agents/store/types';
import type { AgentWorker } from '../agents/worker';
import { exactScore, jsonSubsetScore, rubricScore, SCORER_VERSIONS, testPassRateScore, type Score } from './scorers';
import type { EvalCase, EvalCaseResult, EvalRun, EvalSuite } from './types';

/**
 * Evaluation harness (FR-6, INV-7).
 *
 * One agent run per case, with the case's fixed seed and the suite's
 * budgets, all through the normal enforcer. Each eval run stores the hash of
 * the case definitions it ran against; two eval runs are comparable only if
 * that hash matches, and every difference is attributed to the two agent
 * versions being compared.
 */

export function casesHash(suite: EvalSuite, cases: EvalCase[]): string {
  return hashValue({
    agent: suite.agentName,
    budgets: suite.budgets,
    cases: cases.map((c) => ({ name: c.name, input: c.input, expected: c.expected, scorer: c.scorer, scorerVersion: SCORER_VERSIONS[c.scorer], seed: c.seed })),
  });
}

export interface HarnessDeps {
  store: ControlTowerStore;
  service: ControlTowerService;
  worker: AgentWorker;
  grader?: AgentModelProvider;
}

async function scoreCase(c: EvalCase, status: string, result: unknown, grader?: AgentModelProvider): Promise<Score> {
  const input = { status, result, expected: c.expected };
  switch (c.scorer) {
    case 'exact':
      return exactScore(input);
    case 'json_subset':
      return jsonSubsetScore(input);
    case 'test_pass_rate':
      return testPassRateScore(input);
    case 'rubric':
      if (!grader) return { score: 0, notes: 'no grader configured' };
      return rubricScore({ ...input, rubric: String((c.expected as { rubric?: string })?.rubric ?? c.expected) }, grader, AbortSignal.timeout(30_000));
  }
}

/** Creates the eval record (status 'running') without executing it. */
export async function prepareEval(deps: HarnessDeps, ownerUserId: string, suiteId: string, agentVersion: string): Promise<EvalRun> {
  const suite = await deps.store.getSuite(suiteId);
  if (!suite || suite.ownerUserId !== ownerUserId) throw new Error('Suite not found');
  const cases = await deps.store.listCases(suite.id);
  return deps.store.createEvalRun({
    id: newId('eval'),
    suiteId: suite.id,
    ownerUserId,
    agentVersion,
    status: 'running',
    casesHash: casesHash(suite, cases),
    score: null,
    details: [],
    createdAt: new Date().toISOString(),
    finishedAt: null,
  });
}

/** Runs every case of a prepared eval through the enforcer and scores it. */
export async function executeEval(deps: HarnessDeps, evalRun: EvalRun): Promise<EvalRun> {
  const suite = (await deps.store.getSuite(evalRun.suiteId))!;
  const cases = await deps.store.listCases(suite.id);
  if (casesHash(suite, cases) !== evalRun.casesHash) {
    await deps.store.updateEvalRun(evalRun.id, { status: 'failed', finishedAt: new Date().toISOString() });
    throw new Error('Suite changed after the eval was prepared');
  }
  const details: EvalCaseResult[] = [];
  try {
    for (const c of cases) {
      const { run } = await deps.service.createRun(
        evalRun.ownerUserId,
        { agent: suite.agentName, version: evalRun.agentVersion, input: c.input, seed: c.seed, budgets: suite.budgets },
        { evalRunId: evalRun.id, evalCaseId: c.id }
      );
      const final = (await deps.worker.runById(run.id))!;
      const score = await scoreCase(c, final.status, final.result, deps.grader);
      details.push({
        caseId: c.id,
        caseName: c.name,
        runId: final.id,
        status: final.status,
        score: score.score,
        scorer: c.scorer,
        scorerVersion: SCORER_VERSIONS[c.scorer],
        resultHash: final.resultHash,
        notes: score.notes,
        usage: final.usage,
      });
      await deps.store.updateEvalRun(evalRun.id, { details });
    }
    const score = details.length ? details.reduce((s, d) => s + d.score, 0) / details.length : 0;
    return (await deps.store.updateEvalRun(evalRun.id, { status: 'completed', score, details, finishedAt: new Date().toISOString() }))!;
  } catch (err) {
    await deps.store.updateEvalRun(evalRun.id, { status: 'failed', details, finishedAt: new Date().toISOString() });
    throw err;
  }
}

export async function runEval(deps: HarnessDeps, ownerUserId: string, suiteId: string, agentVersion: string): Promise<EvalRun> {
  return executeEval(deps, await prepareEval(deps, ownerUserId, suiteId, agentVersion));
}

export interface Comparison {
  comparable: boolean;
  reason: string | null;
  a: { id: string; agentVersion: string; score: number | null };
  b: { id: string; agentVersion: string; score: number | null };
  delta: number | null;
  cases: Array<{ caseName: string; a: number; b: number; delta: number; change: 'improved' | 'regressed' | 'same'; resultChanged: boolean }>;
  regressions: string[];
  improvements: string[];
}

/** Regression comparison between two eval runs of the same suite (GET /compare?a&b). */
export function compareEvalRuns(a: EvalRun, b: EvalRun): Comparison {
  const base: Comparison = {
    comparable: true,
    reason: null,
    a: { id: a.id, agentVersion: a.agentVersion, score: a.score },
    b: { id: b.id, agentVersion: b.agentVersion, score: b.score },
    delta: a.score !== null && b.score !== null ? b.score - a.score : null,
    cases: [],
    regressions: [],
    improvements: [],
  };
  if (a.suiteId !== b.suiteId) return { ...base, comparable: false, reason: 'different suites', delta: null };
  if (a.casesHash !== b.casesHash) return { ...base, comparable: false, reason: 'suite cases, seeds, budgets or scorers changed between runs', delta: null };
  if (a.status !== 'completed' || b.status !== 'completed') return { ...base, comparable: false, reason: 'both eval runs must be completed', delta: null };

  const byCase = new Map(a.details.map((d) => [d.caseId, d]));
  for (const db of b.details) {
    const da = byCase.get(db.caseId);
    if (!da) continue;
    const delta = db.score - da.score;
    const change = delta > 1e-9 ? 'improved' : delta < -1e-9 ? 'regressed' : 'same';
    base.cases.push({ caseName: db.caseName, a: da.score, b: db.score, delta, change, resultChanged: da.resultHash !== db.resultHash });
    if (change === 'regressed') base.regressions.push(db.caseName);
    if (change === 'improved') base.improvements.push(db.caseName);
  }
  return base;
}
