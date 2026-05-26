import { newId } from '@/lib/ids';
import type { ControlTowerStore } from '../agents/store/types';
import type { EvalCase, EvalSuite } from './types';

/**
 * Built-in suite: Shipshape's generate → verify → repair loop against known
 * defects (mirroring its failure fixtures). Fixed inputs and seeds; the
 * deterministic model makes every score reproducible.
 */
export const SHIPSHAPE_REPAIR_SUITE = {
  name: 'shipshape-repair',
  description: 'Generate a Next.js app, verify it in Proofline, repair injected defects within 3 attempts.',
  agentName: 'shipshape-builder',
  budgets: {
    maxAttempts: 3,
    maxWallMs: 120_000,
    maxTokens: 600_000,
    maxCostMicroUsd: 1_000_000,
    maxToolCalls: 10,
    maxModelCalls: 5,
    maxOutputBytes: 1_000_000,
  },
  cases: [
    { name: 'clean build', fault: null, expected: { passed: true, attempts: 1 }, scorer: 'json_subset' as const },
    { name: 'JSON trailing comma', fault: 'json_trailing_comma', expected: { passed: true }, scorer: 'json_subset' as const },
    { name: 'TSX syntax error', fault: 'tsx_syntax', expected: { passed: true }, scorer: 'json_subset' as const },
    { name: 'failing generated test', fault: 'failing_test', expected: null, scorer: 'test_pass_rate' as const },
    { name: 'unrepairable config', fault: 'unrepairable', expected: { passed: false, attempts: 3, keptLastGood: 'v1' }, scorer: 'json_subset' as const },
  ],
};

export async function ensureBuiltinSuites(store: ControlTowerStore, ownerUserId: string): Promise<EvalSuite[]> {
  const existing = await store.listSuites(ownerUserId);
  const def = SHIPSHAPE_REPAIR_SUITE;
  if (existing.some((s) => s.name === def.name)) return existing;
  const suite: EvalSuite = {
    id: newId('suite'),
    ownerUserId,
    name: def.name,
    description: def.description,
    agentName: def.agentName,
    budgets: def.budgets,
    createdAt: new Date().toISOString(),
  };
  const cases: EvalCase[] = def.cases.map((c, i) => ({
    id: newId('case'),
    suiteId: suite.id,
    position: i,
    name: c.name,
    input: { prompt: 'A task tracker with categories and due dates', name: 'Task Tracker', fault: c.fault, baselineVersion: 'v1' },
    expected: c.expected,
    scorer: c.scorer,
    seed: 1000 + i,
  }));
  await store.upsertSuite(suite, cases);
  return store.listSuites(ownerUserId);
}
