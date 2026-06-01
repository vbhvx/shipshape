import { describe, it, expect } from 'vitest';
import type { Budgets } from '@/modules/agents/types';
import { storeFactories, newRunInput, verifyChain, testPrisma } from '../helpers/control-tower';

/**
 * One contract, two stores. Memory always runs; Postgres runs when
 * TEST_DATABASE_URL points at a throwaway database (CI service, or a local
 * initdb instance). Concurrency here means real concurrent statements on a
 * pooled connection for Postgres.
 */

const factories = await storeFactories();

describe.each(factories)('ControlTowerStore contract (%s)', (kind, makeStore) => {
  const W = 'worker_a';

  async function runningRun(budgets: Partial<Budgets> = {}) {
    const store = await makeStore();
    const { run } = await store.createRun(newRunInput({ budgets }));
    const claimed = await store.claimRun(W, 30_000, run.id);
    expect(claimed?.status).toBe('RUNNING');
    return { store, run: claimed! };
  }

  describe('idempotent run creation (§9 duplicate run start)', () => {
    it('returns the same run for the same owner and key, even when requests race', async () => {
      const store = await makeStore();
      const key = `idem_${Date.now()}_${Math.random()}`;
      const results = await Promise.all(
        Array.from({ length: 12 }, () => store.createRun(newRunInput({ idempotencyKey: key })))
      );
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.run.id)).size).toBe(1);
    });

    it('scopes keys per owner', async () => {
      const store = await makeStore();
      const key = `idem_owner_${Date.now()}`;
      const a = await store.createRun(newRunInput({ idempotencyKey: key, ownerUserId: 'usr_a' }));
      const b = await store.createRun(newRunInput({ idempotencyKey: key, ownerUserId: 'usr_b' }));
      expect(a.created && b.created).toBe(true);
      expect(a.run.id).not.toBe(b.run.id);
    });
  });

  describe('claims and leases', () => {
    it('lets exactly one of many concurrent workers claim a queued run', async () => {
      const store = await makeStore();
      const { run } = await store.createRun(newRunInput());
      const claims = await Promise.all(Array.from({ length: 10 }, (_, i) => store.claimRun(`w${i}`, 30_000, run.id)));
      expect(claims.filter(Boolean)).toHaveLength(1);
    });

    it('hands an expired lease to another worker and fences the old one out', async () => {
      const { store, run } = await runningRun();
      expect(await store.claimExpired('worker_b', 30_000, new Date(Date.now() - 60_000), run.id)).toBeNull();
      const taken = await store.claimExpired('worker_b', 30_000, new Date(Date.now() + 60_000), run.id);
      expect(taken?.id).toBe(run.id);
      expect(taken?.leaseOwner).toBe('worker_b');
      expect(taken?.resumeCount).toBe(1);
      expect(await store.reserve(run.id, W, { toolCalls: 1 })).toEqual({ ok: false, reason: 'lease_lost' });
      expect(await store.renewLease(run.id, W, 1000)).toBe(false);
      expect((await store.reserve(run.id, 'worker_b', { toolCalls: 1 })).ok).toBe(true);
    });
  });

  describe('budget reservation (INV-1)', () => {
    it('never lets concurrent reservations exceed a budget', async () => {
      const { store, run } = await runningRun({ maxToolCalls: 10 });
      const results = await Promise.all(Array.from({ length: 40 }, () => store.reserve(run.id, W, { toolCalls: 1 })));
      expect(results.filter((r) => r.ok)).toHaveLength(10);
      const failed = results.filter((r) => !r.ok);
      expect(failed.every((r) => !r.ok && r.reason === 'budget' && r.dimension === 'toolCalls')).toBe(true);
      expect((await store.getRun(run.id))!.usage.toolCalls).toBe(10);
    });

    it('admits uneven concurrent token reservations up to, never past, the cap', async () => {
      const { store, run } = await runningRun({ maxTokens: 1000 });
      const sizes = Array.from({ length: 30 }, (_, i) => 37 + ((i * 53) % 97));
      const results = await Promise.all(sizes.map((tokens) => store.reserve(run.id, W, { tokens })));
      const admitted = sizes.filter((_, i) => results[i].ok).reduce((a, b) => a + b, 0);
      const used = (await store.getRun(run.id))!.usage.tokens;
      expect(used).toBe(admitted);
      expect(used).toBeLessThanOrEqual(1000);
      expect(used).toBeGreaterThan(1000 - 133); // admission stops only when the next one would not fit
    });

    it('checks every dimension in one step', async () => {
      const { store, run } = await runningRun({ maxCostMicroUsd: 100 });
      const r = await store.reserve(run.id, W, { tokens: 1, costMicroUsd: 101 });
      expect(r).toEqual({ ok: false, reason: 'budget', dimension: 'costMicroUsd' });
      expect((await store.getRun(run.id))!.usage.tokens).toBe(0); // nothing partially applied
    });

    it('refunds unused reservation without going below zero', async () => {
      const { store, run } = await runningRun();
      await store.reserve(run.id, W, { tokens: 500 });
      await store.release(run.id, { tokens: 300 });
      expect((await store.getRun(run.id))!.usage.tokens).toBe(200);
      await store.release(run.id, { tokens: 9_999 });
      expect((await store.getRun(run.id))!.usage.tokens).toBe(0);
    });

    it('refuses reservations once the run is killed (INV-4 at the storage layer)', async () => {
      const { store, run } = await runningRun();
      const kill = await store.requestKill(run.id, 'kill_switch');
      expect(kill.killed).toBe(true);
      expect(kill.run?.status).toBe('KILLED');
      expect(await store.reserve(run.id, W, { modelCalls: 1 })).toEqual({ ok: false, reason: 'not_running' });
    });
  });

  describe('state machine', () => {
    it('lets only one of two racing terminal transitions win, and terminal is final', async () => {
      const { store, run } = await runningRun();
      const [a, b] = await Promise.all([
        store.transition(run.id, ['RUNNING'], 'SUCCEEDED', { stopReason: 'done' }, W),
        store.requestKill(run.id, 'kill_switch'),
      ]);
      expect(Number(!!a) + Number(b.killed)).toBe(1);
      const final = (await store.getRun(run.id))!.status;
      expect(await store.transition(run.id, ['RUNNING', 'QUEUED'], 'FAILED')).toBeNull();
      expect((await store.getRun(run.id))!.status).toBe(final);
    });

    it('can kill a queued run before any worker claims it', async () => {
      const store = await makeStore();
      const { run } = await store.createRun(newRunInput());
      expect((await store.requestKill(run.id, 'kill_switch')).killed).toBe(true);
      expect(await store.claimRun(W, 1000, run.id)).toBeNull();
    });
  });

  describe('event log (INV-5)', () => {
    it('assigns gap-free sequence numbers and a valid hash chain under concurrent appends', async () => {
      const { store, run } = await runningRun();
      await Promise.all(Array.from({ length: 25 }, (_, i) => store.appendEvent(run.id, 'test', { i })));
      const events = await store.listEvents(run.id);
      expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
      expect(verifyChain(events)).toBeNull();
    });

    it('redacts secrets before they are stored', async () => {
      const { store, run } = await runningRun();
      await store.appendEvent(run.id, 'tool_call_completed', {
        apiKey: 'AIzaSyD-this-is-not-real-but-shaped-1234567',
        nested: { note: 'connect to postgresql://admin:hunter2@db.internal:5432/app', tokens: 12 },
      });
      const [event] = await store.listEvents(run.id);
      const text = JSON.stringify(event.payload);
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('AIzaSy');
      expect((event.payload.nested as { tokens: number }).tokens).toBe(12);
    });

    it('detects tampering through the hash chain', async () => {
      const { store, run } = await runningRun();
      await store.appendEvent(run.id, 'a', { v: 1 });
      await store.appendEvent(run.id, 'b', { v: 2 });
      const events = await store.listEvents(run.id);
      events[0] = { ...events[0], payload: { v: 999 } };
      expect(verifyChain(events)).toBe(1);
    });

    it.runIf(kind === 'postgres')('rejects UPDATE and DELETE on the event table', async () => {
      const { store, run } = await runningRun();
      await store.appendEvent(run.id, 'a', { v: 1 });
      const db = testPrisma();
      await expect(db.$executeRaw`UPDATE "agent_run_events" SET "payload" = '{}' WHERE "runId" = ${run.id}`).rejects.toThrow(/append-only/);
      await expect(db.$executeRaw`DELETE FROM "agent_run_events" WHERE "runId" = ${run.id}`).rejects.toThrow(/append-only/);
      expect(await store.listEvents(run.id)).toHaveLength(1);
    });

    it.runIf(kind === 'postgres')('enforces usage <= budget with a CHECK constraint as a backstop', async () => {
      const { run } = await runningRun({ maxToolCalls: 2 });
      const db = testPrisma();
      await expect(db.$executeRaw`UPDATE "agent_runs" SET "usedToolCalls" = 3 WHERE "id" = ${run.id}`).rejects.toThrow(/within_budget/);
    });

    it('retention purge removes ended runs with their events and keeps live ones', async () => {
      const store = await makeStore();
      const { run: live } = await store.createRun(newRunInput());
      const { run: ended } = await store.createRun(newRunInput());
      await store.claimRun(W, 30_000, ended.id);
      await store.appendEvent(ended.id, 'x', {});
      await store.transition(ended.id, ['RUNNING'], 'SUCCEEDED', {}, W);
      expect(await store.purgeRunsEndedBefore(new Date(Date.now() + 60_000))).toBeGreaterThanOrEqual(1);
      expect(await store.getRun(ended.id)).toBeNull();
      expect(await store.listEvents(ended.id)).toHaveLength(0);
      expect(await store.getRun(live.id)).not.toBeNull();
    });
  });

  describe('approvals', () => {
    it('creates one approval per call and decides it exactly once', async () => {
      const { store, run } = await runningRun();
      const row = { id: `apr_${Date.now()}_${Math.random()}`, runId: run.id, callId: 3, tool: 'deploy.publish', argsHash: 'h', args: {}, status: 'pending' as const, requestedAt: new Date().toISOString(), decidedAt: null, decidedBy: null };
      const a = await store.createApproval(row);
      const again = await store.createApproval({ ...row, id: 'other' });
      expect(again.id).toBe(a.id);
      const decisions = await Promise.all([
        store.decideApproval(a.id, 'approved', 'usr_1'),
        store.decideApproval(a.id, 'denied', 'usr_2'),
      ]);
      expect(decisions.filter(Boolean)).toHaveLength(1);
    });
  });
});
