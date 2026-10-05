import { z } from 'zod';
import type { Budgets, BudgetDimension, Usage } from './types';
import { USAGE_TO_BUDGET } from './types';

/** Platform ceilings. A run request above any of these is rejected, not clamped. */
export const BUDGET_CEILING: Budgets = {
  maxAttempts: 10,
  maxWallMs: 600_000,
  maxTokens: 2_000_000,
  maxCostMicroUsd: 5_000_000, // $5.00
  maxToolCalls: 500,
  maxModelCalls: 200,
  maxOutputBytes: 20_000_000,
};

export const DEFAULT_BUDGETS: Budgets = {
  maxAttempts: 3,
  maxWallMs: 60_000,
  maxTokens: 200_000,
  maxCostMicroUsd: 500_000, // $0.50
  maxToolCalls: 25,
  maxModelCalls: 10,
  maxOutputBytes: 2_000_000,
};

const bounded = (max: number) => z.number().int().min(1).max(max);

export const BudgetsSchema = z
  .object({
    maxAttempts: bounded(BUDGET_CEILING.maxAttempts),
    maxWallMs: z.number().int().min(100).max(BUDGET_CEILING.maxWallMs),
    maxTokens: bounded(BUDGET_CEILING.maxTokens),
    maxCostMicroUsd: bounded(BUDGET_CEILING.maxCostMicroUsd),
    maxToolCalls: bounded(BUDGET_CEILING.maxToolCalls),
    maxModelCalls: bounded(BUDGET_CEILING.maxModelCalls),
    maxOutputBytes: bounded(BUDGET_CEILING.maxOutputBytes),
  })
  .strict();

export const PartialBudgetsSchema = BudgetsSchema.partial();

/** Merges requested budgets over the agent's defaults and validates against the ceiling. */
export function resolveBudgets(requested: Partial<Budgets> | undefined, defaults: Budgets = DEFAULT_BUDGETS): Budgets {
  return BudgetsSchema.parse({ ...defaults, ...(requested ?? {}) });
}

/** Remaining headroom per dimension (for the console and for agents to plan with). */
export function remaining(budgets: Budgets, usage: Usage): Usage {
  const out = {} as Usage;
  for (const [dim, key] of Object.entries(USAGE_TO_BUDGET) as Array<[keyof Usage, keyof Budgets]>) {
    out[dim] = Math.max(0, budgets[key] - usage[dim]);
  }
  return out;
}

export function exceededDimensions(budgets: Budgets, usage: Usage): BudgetDimension[] {
  return (Object.entries(USAGE_TO_BUDGET) as Array<[keyof Usage, keyof Budgets]>)
    .filter(([dim, key]) => usage[dim] > budgets[key])
    .map(([dim]) => dim);
}

/**
 * Model cost in micro-USD for a token count, rounded up so the reservation is
 * never below the true price.
 */
export function modelCostMicroUsd(
  pricing: { inputMicroUsdPer1k: number; outputMicroUsdPer1k: number },
  inputTokens: number,
  outputTokens: number
): number {
  return Math.ceil((inputTokens * pricing.inputMicroUsdPer1k) / 1000) + Math.ceil((outputTokens * pricing.outputMicroUsdPer1k) / 1000);
}
