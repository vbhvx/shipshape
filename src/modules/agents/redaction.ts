import { scrubSecrets } from '@/server/security/safe-paths';

/**
 * Redaction applied before anything enters the event log (blueprint §5:
 * "secrets never stored in events"). Sensitive keys are replaced wholesale;
 * string values are scrubbed for credential shapes.
 *
 * The key pattern is narrower than the logger's on purpose: usage fields such
 * as `tokens` or `maxTokens` are budget data, not secrets.
 */

const SENSITIVE_KEY =
  /^(.*[_-])?(password|passwd|secret|api[-_]?key|apikey|authorization|cookie|access[-_]?token|refresh[-_]?token|session[-_]?token|bearer|private[-_]?key|credentials?|client[-_]?secret)$/i;

const EXTRA_PATTERNS: Array<[RegExp, string]> = [
  [/sk_(?:test|live)_[A-Za-z0-9]{10,}/g, '[REDACTED_SECRET_KEY]'],
  [/Bearer\s+[A-Za-z0-9._~+/-]{16,}=*/g, 'Bearer [REDACTED]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/gi, 'postgresql://[REDACTED]@'],
];

export const REDACTED = '[REDACTED]';

export function redactString(value: string): string {
  let out = scrubSecrets(value);
  for (const [pattern, replacement] of EXTRA_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export function redactPayload<T>(value: T, depth = 0): T {
  if (depth > 12) return '[TRUNCATED_DEPTH]' as unknown as T;
  if (typeof value === 'string') return redactString(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactPayload(v, depth + 1)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redactPayload(inner, depth + 1);
    }
    return out as T;
  }
  return value;
}
