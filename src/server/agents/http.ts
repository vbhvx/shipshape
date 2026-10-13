import { ApiError, notFound, conflict, badRequest } from '@/lib/http/errors';
import { ServiceError } from '@/modules/agents/service';
import { remaining } from '@/modules/agents/budgets';
import type { AgentRun } from '@/modules/agents/types';

/** Maps control-tower service errors onto the API's error envelope. */
export async function mapServiceErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError) {
      if (err.code === 'NOT_FOUND') throw notFound(err.message);
      if (err.code === 'CONFLICT') throw conflict(err.message);
      throw badRequest(err.message);
    }
    if (err instanceof Error && err.message === 'Suite not found') throw notFound('Suite not found');
    throw err;
  }
}

/** Public run shape: internal lease fields are dropped, remaining budget is added. */
export function publicRun(run: AgentRun) {
  const { leaseOwner: _l, leaseExpiresAt: _e, requestHash: _r, ...rest } = run;
  return { ...rest, remaining: remaining(run.budgets, run.usage) };
}

export function idempotencyKey(req: Request): string | null {
  const key = req.headers.get('idempotency-key');
  if (key === null) return null;
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new ApiError('BAD_REQUEST', 'Idempotency-Key must be 8-128 characters of [A-Za-z0-9._:-]');
  return key;
}
