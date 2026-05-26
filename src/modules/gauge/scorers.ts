import { canonicalJson } from '../agents/hash';
import type { AgentModelProvider } from '../agents/model';
import type { ScorerName } from './types';

/**
 * Scorers (blueprint §7): exact match, structural (JSON subset), test pass
 * rate, and model-graded with a fixed rubric. The first three are pure
 * functions of (result, expected), so repeated evaluations of the same
 * results score identically (INV-7). The rubric scorer depends on its grader
 * model; with a deterministic grader it is stable, with a real LLM it is not,
 * and its score is only as good as the grader (a known limit).
 */

export const SCORER_VERSIONS: Record<ScorerName, string> = {
  exact: '1',
  json_subset: '1',
  test_pass_rate: '1',
  rubric: '1',
};

export interface ScoreInput {
  status: string;
  result: unknown;
  expected: unknown;
}

export interface Score {
  score: number;
  notes: string;
}

export function exactScore({ status, result, expected }: ScoreInput): Score {
  if (status !== 'SUCCEEDED') return { score: 0, notes: `run ${status}` };
  const same = canonicalJson(result) === canonicalJson(expected);
  return { score: same ? 1 : 0, notes: same ? 'exact match' : 'result differs from expected' };
}

/** Every key/value in `expected` must appear in `actual` (arrays: same length, element-wise subset). */
export function isSubset(expected: unknown, actual: unknown): boolean {
  if (expected === null || typeof expected !== 'object') return canonicalJson(expected) === canonicalJson(actual);
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => isSubset(e, actual[i]));
  }
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
  return Object.entries(expected as Record<string, unknown>).every(([k, v]) => isSubset(v, (actual as Record<string, unknown>)[k]));
}

export function jsonSubsetScore({ status, result, expected }: ScoreInput): Score {
  if (status !== 'SUCCEEDED') return { score: 0, notes: `run ${status}` };
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    return { score: isSubset(expected, result) ? 1 : 0, notes: 'scalar comparison' };
  }
  const keys = Object.keys(expected as Record<string, unknown>);
  const matched = keys.filter((k) => isSubset((expected as Record<string, unknown>)[k], (result as Record<string, unknown> | null)?.[k]));
  const missed = keys.filter((k) => !matched.includes(k));
  return { score: keys.length ? matched.length / keys.length : 1, notes: missed.length ? `mismatched: ${missed.join(', ')}` : 'all expected fields match' };
}

/** Uses `result.verification.tests` (Proofline's verdict) when present. */
export function testPassRateScore({ status, result }: ScoreInput): Score {
  if (status !== 'SUCCEEDED') return { score: 0, notes: `run ${status}` };
  const tests = (result as { verification?: { tests?: { passed: number; total: number } } } | null)?.verification?.tests;
  if (!tests || !tests.total) return { score: 0, notes: 'no test results in output' };
  return { score: tests.passed / tests.total, notes: `${tests.passed}/${tests.total} tests passed` };
}

export const RUBRIC_PROMPT_VERSION = 'rubric-v1';

/** Model-graded: the grader returns a JSON {score: 0..1}. Fixed rubric text, temperature-0 grader expected. */
export async function rubricScore(input: ScoreInput & { rubric: string }, grader: AgentModelProvider, signal: AbortSignal): Promise<Score> {
  if (input.status !== 'SUCCEEDED') return { score: 0, notes: `run ${input.status}` };
  const prompt = `[${RUBRIC_PROMPT_VERSION}] Score the RESULT against the RUBRIC from 0 to 1. Reply only with JSON {"score": number, "reason": string}.\nRUBRIC: ${input.rubric}\nRESULT: ${canonicalJson(input.result)}`;
  const reply = await grader.generate({ purpose: 'grade', prompt, maxOutputTokens: 200 }, signal);
  try {
    const parsed = JSON.parse(reply.text) as { score: number; reason?: string };
    const score = Math.max(0, Math.min(1, Number(parsed.score)));
    return { score: Number.isFinite(score) ? score : 0, notes: `grader: ${String(parsed.reason ?? '').slice(0, 200)}` };
  } catch {
    return { score: 0, notes: 'grader reply was not valid JSON' };
  }
}
