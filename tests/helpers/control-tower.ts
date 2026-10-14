import { newId } from '@/lib/ids';
import { DEFAULT_BUDGETS } from '@/modules/agents/budgets';
import { eventHash } from '@/modules/agents/hash';
import type { ControlTowerStore } from '@/modules/agents/store/types';
import type { Budgets, NewAgentRun, RunEvent } from '@/modules/agents/types';
import { MemoryControlTowerStore } from '@/modules/agents/store/memory-store';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Store factories for contract tests. The Postgres store is only built
 * against TEST_DATABASE_URL (a throwaway database); it never reads
 * DATABASE_URL, so these tests cannot touch a real environment.
 */
export async function storeFactories(): Promise<Array<[string, () => Promise<ControlTowerStore>]>> {
  const factories: Array<[string, () => Promise<ControlTowerStore>]> = [
    ['memory', async () => new MemoryControlTowerStore()],
  ];
  if (TEST_DATABASE_URL) {
    factories.push(['postgres', async () => postgresStore()]);
  }
  return factories;
}

let pgStore: ControlTowerStore | null = null;
export async function postgresStore(): Promise<ControlTowerStore> {
  if (!TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
  if (pgStore) return pgStore;
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const { PrismaClient } = await import('@/generated/prisma/client');
  const { PostgresControlTowerStore } = await import('@/modules/agents/store/postgres-store');
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL, max: 20 }) });
  pgStore = new PostgresControlTowerStore(client);
  (globalThis as { __ctPrisma?: unknown }).__ctPrisma = client;
  return pgStore;
}

export function testPrisma(): import('@/generated/prisma/client').PrismaClient {
  const client = (globalThis as { __ctPrisma?: unknown }).__ctPrisma;
  if (!client) throw new Error('postgresStore() has not been created');
  return client as import('@/generated/prisma/client').PrismaClient;
}

export function newRunInput(overrides: Partial<Omit<NewAgentRun, 'budgets'>> & { budgets?: Partial<Budgets> } = {}): NewAgentRun {
  return {
    id: newId('arun'),
    ownerUserId: overrides.ownerUserId ?? 'usr_ct_test',
    agentName: overrides.agentName ?? 'test-agent',
    agentVersion: overrides.agentVersion ?? '1.0.0',
    requestHash: overrides.requestHash ?? 'req',
    input: overrides.input ?? {},
    seed: overrides.seed ?? 1,
    idempotencyKey: overrides.idempotencyKey ?? null,
    evalRunId: overrides.evalRunId ?? null,
    evalCaseId: overrides.evalCaseId ?? null,
    ...overrides,
    budgets: { ...DEFAULT_BUDGETS, ...(overrides.budgets ?? {}) },
  };
}

/** Recomputes the hash chain; returns the first broken seq or null. */
export function verifyChain(events: RunEvent[]): number | null {
  let prev = '';
  for (const e of events) {
    if (e.prevHash !== prev || eventHash(prev, e.seq, e.type, e.payload) !== e.hash) return e.seq;
    prev = e.hash;
  }
  return null;
}
