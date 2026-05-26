export const SCORERS = ['exact', 'json_subset', 'test_pass_rate', 'rubric'] as const;
export type ScorerName = (typeof SCORERS)[number];

export interface EvalSuite {
  id: string;
  ownerUserId: string;
  name: string;
  description: string;
  agentName: string;
  budgets: import('../agents/types').Budgets;
  createdAt: string;
}

export interface EvalCase {
  id: string;
  suiteId: string;
  position: number;
  name: string;
  input: unknown;
  expected: unknown;
  scorer: ScorerName;
  seed: number;
}

export interface EvalCaseResult {
  caseId: string;
  caseName: string;
  runId: string;
  status: string;
  score: number;
  scorer: ScorerName;
  scorerVersion: string;
  resultHash: string | null;
  notes: string;
  usage: import('../agents/types').Usage;
}

export interface EvalRun {
  id: string;
  suiteId: string;
  ownerUserId: string;
  agentVersion: string;
  status: 'running' | 'completed' | 'failed';
  casesHash: string;
  score: number | null;
  details: EvalCaseResult[];
  createdAt: string;
  finishedAt: string | null;
}
