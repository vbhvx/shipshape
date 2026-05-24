import { createHash } from 'crypto';

/** JSON with sorted object keys, so equal values always hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const inner = (value as Record<string, unknown>)[key];
      if (inner !== undefined) out[key] = sortKeys(inner);
    }
    return out;
  }
  return value;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function hashValue(value: unknown): string {
  return sha256(canonicalJson(value ?? null));
}

/** Hash of one event, chained to the previous event's hash. */
export function eventHash(prevHash: string, seq: number, type: string, payload: unknown): string {
  return sha256(`${prevHash}\n${seq}\n${type}\n${canonicalJson(payload)}`);
}

export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, 'utf-8');
}

/**
 * One decision = one call the agent asked for, identified by kind, name and
 * the hash of its canonical request. The decisions hash is the run's
 * behaviour fingerprint that replay must reproduce (INV-6).
 */
export function decisionKey(call: { kind: string; name?: string; requestHash: string }): string {
  return `${call.kind}:${call.name ?? ''}:${call.requestHash}`;
}

export function decisionsHash(decisions: string[], resultHash: string | null): string {
  return sha256([...decisions, `result:${resultHash ?? 'none'}`].join('\n'));
}
