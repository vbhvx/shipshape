import { redactPayload } from '@/modules/agents/redaction';
import { utf8Bytes } from '@/modules/agents/hash';
import { NucleusError, type AgentMemory } from './types';

export const DEFAULT_MEMORY_QUOTA = { maxKeys: 100, maxBytes: 64 * 1024 };

/**
 * Per-agent-name key/value memory. The only way to obtain a view is `for(agentName)`,
 * and the view carries no namespace argument, so one agent cannot name another's data.
 */
export class MemoryStore {
  private spaces = new Map<string, Map<string, string>>();

  for(agentName: string, quota: { maxKeys?: number; maxBytes?: number } = {}, canRead = true, canWrite = true): AgentMemory {
    const maxKeys = quota.maxKeys ?? DEFAULT_MEMORY_QUOTA.maxKeys;
    const maxBytes = quota.maxBytes ?? DEFAULT_MEMORY_QUOTA.maxBytes;
    const space = () => {
      let s = this.spaces.get(agentName);
      if (!s) this.spaces.set(agentName, (s = new Map()));
      return s;
    };
    const deny = (cap: string) => {
      throw new NucleusError('CAPABILITY_DENIED', `Agent ${agentName} lacks capability ${cap}`);
    };
    return {
      get: (key) => {
        if (!canRead) deny('memory:read');
        const raw = space().get(key);
        return raw === undefined ? undefined : JSON.parse(raw);
      },
      set: (key, value) => {
        if (!canWrite) deny('memory:write');
        const raw = JSON.stringify(redactPayload(value ?? null));
        const s = space();
        const next = new Map(s);
        next.set(key, raw);
        if (next.size > maxKeys) throw new NucleusError('MEMORY_QUOTA', `Memory key quota (${maxKeys}) exceeded`);
        let bytes = 0;
        for (const [k, v] of next) bytes += utf8Bytes(k) + utf8Bytes(v);
        if (bytes > maxBytes) throw new NucleusError('MEMORY_QUOTA', `Memory byte quota (${maxBytes}) exceeded`);
        s.set(key, raw);
      },
      delete: (key) => {
        if (!canWrite) deny('memory:write');
        return space().delete(key);
      },
      keys: () => {
        if (!canRead) deny('memory:read');
        return [...space().keys()].sort();
      },
    };
  }

  /** Operator view for tests and the console; not exposed to agents. */
  snapshot(agentName: string): Record<string, unknown> {
    return Object.fromEntries([...(this.spaces.get(agentName) ?? [])].map(([k, v]) => [k, JSON.parse(v)]));
  }
}
