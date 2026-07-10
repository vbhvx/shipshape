/** Joins class names, dropping falsy entries. The app's only class helper; no dependency needed. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
