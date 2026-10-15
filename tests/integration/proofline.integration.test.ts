import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { verifyInIsolation, staticChecks, type SourceFile } from '@/modules/proofline';
import { kilnDriver, tempKiln } from '../helpers/kiln';

vi.setConfig({ testTimeout: 30_000 });

/** Proofline: verification of generated code in isolation (P4 module 37). */

const { kiln, root } = tempKiln();
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const good: SourceFile[] = [
  { path: 'package.json', content: JSON.stringify({ name: 'demo', scripts: { dev: 'next dev' } }) },
  { path: 'src/app/page.tsx', content: 'export default function Page() { return <main className="p-4">Hello</main>; }\n' },
  { path: 'src/lib/sum.ts', content: 'export const sum = (a: number, b: number): number => a + b;\n' },
  {
    path: 'tests/app.test.mjs',
    content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('package name', () => { assert.equal(JSON.parse(fs.readFileSync('package.json','utf8')).name, 'demo'); });\ntest('page exports default', () => { assert.match(fs.readFileSync('src/app/page.tsx','utf8'), /export default/); });\n",
  },
];

const replace = (files: SourceFile[], p: string, content: string) => files.map((f) => (f.path === p ? { ...f, content } : f));
const verify = (files: SourceFile[], extra = {}) => verifyInIsolation(files, { kiln, runId: 'run_proofline', requiredFiles: ['package.json'], stepTimeoutMs: 8_000, ...extra });

describe('Proofline static checks (host, nothing executed)', () => {
  it('rejects traversal, absolute and reserved paths and reports missing files', () => {
    const diags = staticChecks(
      [
        { path: '../escape.ts', content: '' },
        { path: '/etc/passwd', content: '' },
        { path: '__proofline/check.mjs', content: '' },
      ],
      ['package.json']
    );
    expect(diags.map((d) => d.check)).toEqual(['paths', 'paths', 'paths', 'manifest']);
  });
});

describe.skipIf(!kilnDriver)(`Proofline in Kiln (driver: ${kilnDriver?.name ?? 'none'})`, () => {
  it('passes clean code and runs its tests', async () => {
    const v = await verify(good);
    expect(v.failedChecks).toEqual([]);
    expect(v.passed).toBe(true);
    expect(v.tests).toEqual({ passed: 2, failed: 0, total: 2, passRate: 1 });
    expect(v.driver).toBe(kilnDriver!.name);
  });

  it('reports a JSON syntax error with its file', async () => {
    const v = await verify(replace(good, 'package.json', '{"name": "demo",,}'));
    expect(v.passed).toBe(false);
    expect(v.diagnostics.some((d) => d.check === 'syntax' && d.file === 'package.json')).toBe(true);
  });

  it('reports a TSX syntax error with file and line', async () => {
    const v = await verify(replace(good, 'src/app/page.tsx', 'export default function Page() {\n  return <main>Hello</div>;\n}\n'));
    const d = v.diagnostics.find((x) => x.check === 'syntax' && x.file === 'src/app/page.tsx');
    expect(d?.line).toBe(2);
    expect(v.failedChecks).toContain('syntax');
  });

  it('reports failing generated tests and the pass rate', async () => {
    const v = await verify(replace(good, 'package.json', JSON.stringify({ name: 'other' })));
    expect(v.tests).toMatchObject({ passed: 1, failed: 1, total: 2, passRate: 0.5 });
    expect(v.diagnostics.find((d) => d.check === 'tests')?.message).toMatch(/package name/);
  });

  it('never executes files with unsafe paths', async () => {
    const v = await verify([...good, { path: '../../outside.mjs', content: 'x' }]);
    expect(v.checks.map((c) => c.status)).toEqual(['failed', 'skipped', 'skipped']);
  });

  it('contains hostile generated tests: no network, no host files, no secrets, bounded time', async () => {
    const marker = path.join(os.tmpdir(), `proofline-escape-${Date.now()}`);
    process.env.PROOFLINE_HOST_SECRET = 'host-only';
    const hostile = [
      ...good.filter((f) => !f.path.endsWith('.test.mjs')),
      {
        path: 'tests/hostile.test.mjs',
        content: `import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
test('exfiltrate', async () => { await fetch('http://1.1.1.1', { signal: AbortSignal.timeout(2000) }); });
test('write host', () => { fs.writeFileSync(${JSON.stringify(marker)}, 'x'); });
test('read env', () => { assert.equal(process.env.PROOFLINE_HOST_SECRET, 'host-only'); });
`,
      },
    ];
    const v = await verify(hostile);
    expect(v.tests.failed).toBe(3);
    expect(fs.existsSync(marker)).toBe(false);
    delete process.env.PROOFLINE_HOST_SECRET;
  });

  it('stops generated code that never returns and fails the check', async () => {
    const t0 = Date.now();
    const v = await verify([...good, { path: 'tests/hang.test.mjs', content: "import test from 'node:test'; test('spin', () => { for(;;){} });" }], { stepTimeoutMs: 2_000 });
    expect(v.passed).toBe(false);
    expect(v.checks.find((c) => c.name === 'tests')?.sandboxOutcome).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(12_000);
  });

  it('fails closed when the TypeScript parser is unavailable', async () => {
    const v = await verify(good, { typescriptDir: '/nonexistent' });
    expect(v.passed).toBe(false);
    expect(v.failedChecks).toContain('syntax');
  });
});
