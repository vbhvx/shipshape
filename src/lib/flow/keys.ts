import { createHash, randomBytes } from 'node:crypto';

export const API_KEY_PREFIX = 'shp_';

/** Creates a new key. The secret is returned once; only its SHA-256 hash is stored. */
export function generateApiKey(): { secret: string; prefix: string; keyHash: string } {
  const secret = API_KEY_PREFIX + randomBytes(24).toString('base64url');
  return { secret, prefix: secret.slice(0, 10), keyHash: hashApiKey(secret) };
}

export function hashApiKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function looksLikeApiKey(value: string | null | undefined): value is string {
  return !!value && value.startsWith(API_KEY_PREFIX) && value.length >= 20 && value.length <= 128;
}

export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function matchesDeleteConfirmation(input: unknown, email: string): boolean {
  if (typeof input !== 'string') return false;
  const v = input.trim();
  return v === 'DELETE' || v.toLowerCase() === email.toLowerCase();
}

/** Simulated card helpers: only brand and last four digits are ever kept. */
export function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  return 'Card';
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}
