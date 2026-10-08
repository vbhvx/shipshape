import type { ExecutionLimits } from './types';

/** Defaults for one sandboxed process. */
export const DEFAULT_LIMITS: ExecutionLimits = {
  wallTimeMs: 10_000,
  cpuSeconds: 5,
  memoryMb: 256,
  maxOutputBytes: 1_000_000,
  maxFileBytes: 2_000_000,
  maxWorkspaceBytes: 20_000_000,
  maxOpenFiles: 64,
  network: 'none',
  allowSubprocesses: false,
};

/** Platform ceilings: no request, agent or tool can raise a limit above these. */
export const HARD_CEILING: ExecutionLimits = {
  wallTimeMs: 300_000,
  cpuSeconds: 120,
  memoryMb: 1024,
  maxOutputBytes: 10_000_000,
  maxFileBytes: 50_000_000,
  maxWorkspaceBytes: 200_000_000,
  maxOpenFiles: 256,
  network: 'none',
  allowSubprocesses: false,
};

type NumericLimit = Exclude<keyof ExecutionLimits, 'network' | 'allowSubprocesses'>;
const NUMERIC_KEYS: NumericLimit[] = [
  'wallTimeMs',
  'cpuSeconds',
  'memoryMb',
  'maxOutputBytes',
  'maxFileBytes',
  'maxWorkspaceBytes',
  'maxOpenFiles',
];

/**
 * Resolves requested limits against defaults and a ceiling. Each numeric limit
 * becomes min(requested ?? default, ceiling), and never less than 1. Network
 * and subprocess flags are fixed: a request cannot turn them on.
 */
export function resolveLimits(
  requested: Partial<Record<NumericLimit, number>> = {},
  ceiling: Partial<Record<NumericLimit, number>> = {}
): ExecutionLimits {
  const out: ExecutionLimits = { ...DEFAULT_LIMITS };
  for (const key of NUMERIC_KEYS) {
    const want = requested[key] ?? DEFAULT_LIMITS[key];
    const cap = Math.min(ceiling[key] ?? HARD_CEILING[key], HARD_CEILING[key]);
    const value = Number.isFinite(want) ? Math.floor(want) : DEFAULT_LIMITS[key];
    out[key] = Math.max(1, Math.min(value, cap));
  }
  out.network = 'none';
  out.allowSubprocesses = false;
  return out;
}
