import vm from 'vm';
import type { Plan } from './templates';

/**
 * Static checks on a generated app. Nothing is executed: scripts are only
 * compiled to catch syntax errors. Returns human-readable findings.
 */
export function validateApp(files: Record<string, string>, plan: Plan): string[] {
  const findings: string[] = [];
  const html = files['index.html'];
  if (html === undefined) return ['index.html is missing'];

  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
  for (const ref of refs) {
    if (/^(https?:)?\/\//i.test(ref)) findings.push(`external resource ${ref} is not allowed`);
    else if (!/^#/.test(ref) && !(ref in files)) findings.push(`${ref} is referenced but missing`);
  }
  if (/\son[a-z]+\s*=/i.test(html)) findings.push('inline event handlers are not allowed');
  if (/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html)) findings.push('inline scripts are not allowed');

  for (const [path, content] of Object.entries(files)) {
    if (!path.endsWith('.js')) continue;
    if (/\beval\s*\(|new\s+Function\s*\(|document\.write\s*\(/.test(content)) findings.push(`${path} uses eval, new Function or document.write`);
    if (/\b(fetch|XMLHttpRequest|WebSocket|sendBeacon)\b/.test(content)) findings.push(`${path} makes network requests`);
    if (/https?:\/\//i.test(content.replace(/^\s*\/\/.*$/gm, ''))) findings.push(`${path} contains a URL`);
    try {
      new vm.Script(content, { filename: path });
    } catch (err) {
      findings.push(`${path} does not parse: ${(err as Error).message}`);
    }
  }
  for (const f of plan.features) {
    if (!html.includes(`data-feature="${f.id}"`)) findings.push(`feature ${f.id} is not in index.html`);
  }
  return findings;
}
