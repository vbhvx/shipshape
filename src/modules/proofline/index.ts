import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { resolveLimits, type ExecResult, type Kiln } from '@/modules/kiln';
import { validateSafePath } from '@/server/security/safe-paths';
import type { ToolDefinition } from '@/modules/agents/tools';
import { SYNTAX_CHECKER, TEST_RUNNER } from './sandbox-programs';

/**
 * Proofline (P4 module 37): verifies generated code in isolation.
 *
 *  1. static checks on the host, without executing anything: path safety,
 *     size caps, required manifest files
 *  2. a syntax pass in Kiln: JSON.parse and the TypeScript parser over
 *     every source file
 *  3. the generated tests (`*.test.mjs`, node:test) executed in Kiln
 *
 * The verdict lists every diagnostic with its file and line, which is what
 * a repair step needs. A sandbox limit hit (timeout, memory) fails the check.
 */

export interface SourceFile {
  path: string;
  content: string;
}

export interface Diagnostic {
  check: 'paths' | 'manifest' | 'syntax' | 'tests' | 'sandbox';
  file: string | null;
  line: number | null;
  message: string;
}

export type CheckStatus = 'passed' | 'failed' | 'skipped';

export interface Verdict {
  passed: boolean;
  checks: Array<{ name: 'static' | 'syntax' | 'tests'; status: CheckStatus; durationMs: number; sandboxOutcome?: string }>;
  failedChecks: string[];
  diagnostics: Diagnostic[];
  tests: { passed: number; failed: number; total: number; passRate: number | null };
  driver: string | null;
}

export interface VerifyOptions {
  kiln: Kiln;
  runId: string;
  signal?: AbortSignal;
  requiredFiles?: string[];
  runTests?: boolean;
  typescriptDir?: string;
  /** Wall-clock cap for each sandboxed step (default 30s). */
  stepTimeoutMs?: number;
}

export const LIMITS = { maxFiles: 400, maxTotalBytes: 4_000_000 };
const RESERVED = /^__proofline/;
// Proofline's own programs live in a directory with their own package.json, so a
// broken generated package.json cannot break the checker itself.
const OWN_PACKAGE = JSON.stringify({ type: 'module', private: true });

export function typescriptDir(): string {
  // The package directory (not just lib/): Node reads its package.json when loading it.
  return process.env.PROOFLINE_TYPESCRIPT_DIR || path.join(process.cwd(), 'node_modules', 'typescript');
}

export function staticChecks(files: SourceFile[], requiredFiles: string[] = []): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (files.length > LIMITS.maxFiles) out.push({ check: 'paths', file: null, line: null, message: `Too many files (${files.length} > ${LIMITS.maxFiles})` });
  const total = files.reduce((s, f) => s + Buffer.byteLength(f.content, 'utf-8'), 0);
  if (total > LIMITS.maxTotalBytes) out.push({ check: 'paths', file: null, line: null, message: `Files total ${total} bytes (> ${LIMITS.maxTotalBytes})` });
  const seen = new Set<string>();
  for (const f of files) {
    const check = validateSafePath(f.path);
    if (!check.isValid) out.push({ check: 'paths', file: f.path, line: null, message: check.error ?? 'unsafe path' });
    else if (RESERVED.test(check.normalizedPath)) out.push({ check: 'paths', file: f.path, line: null, message: 'Reserved file name' });
    else if (seen.has(check.normalizedPath)) out.push({ check: 'paths', file: f.path, line: null, message: 'Duplicate path' });
    seen.add(check.normalizedPath);
  }
  for (const req of requiredFiles) {
    if (!seen.has(req)) out.push({ check: 'manifest', file: req, line: null, message: `Missing required file ${req}` });
  }
  return out;
}

function lastJsonLine(exec: ExecResult): Record<string, any> | null {
  const line = exec.stdout.trim().split('\n').pop();
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export async function verifyInIsolation(files: SourceFile[], opts: VerifyOptions): Promise<Verdict> {
  const checks: Verdict['checks'] = [];
  const diagnostics: Diagnostic[] = [];
  let driver: string | null = null;
  const tests = { passed: 0, failed: 0, total: 0, passRate: null as number | null };

  const t0 = Date.now();
  const staticDiag = staticChecks(files, opts.requiredFiles);
  diagnostics.push(...staticDiag);
  checks.push({ name: 'static', status: staticDiag.length ? 'failed' : 'passed', durationMs: Date.now() - t0 });

  if (staticDiag.some((d) => d.check === 'paths')) {
    // Never write unsafe paths anywhere, not even into a sandbox.
    checks.push({ name: 'syntax', status: 'skipped', durationMs: 0 }, { name: 'tests', status: 'skipped', durationMs: 0 });
    return finish(checks, diagnostics, tests, driver);
  }

  const fileMap = Object.fromEntries(files.map((f) => [validateSafePath(f.path).normalizedPath, f.content]));
  const tsDir = opts.typescriptDir ?? typescriptDir();
  const tsAvailable = fs.existsSync(path.join(tsDir, 'lib', 'typescript.js'));

  // 2. syntax
  const t1 = Date.now();
  if (!tsAvailable) {
    diagnostics.push({ check: 'sandbox', file: null, line: null, message: `TypeScript not found at ${tsDir}; cannot verify syntax` });
    checks.push({ name: 'syntax', status: 'failed', durationMs: 0 });
  } else {
    const exec = await opts.kiln.exec(
      {
        runId: opts.runId,
        label: 'proofline-syntax',
        files: {
          ...fileMap,
          '__proofline/package.json': OWN_PACKAGE,
          '__proofline/check.mjs': SYNTAX_CHECKER,
          '__proofline/manifest.json': JSON.stringify(Object.keys(fileMap)),
        },
        entry: '__proofline/check.mjs',
        readOnlyMounts: [{ envVar: 'PROOFLINE_TS_DIR', hostPath: tsDir }],
        limits: resolveLimits({ wallTimeMs: opts.stepTimeoutMs ?? 30_000, cpuSeconds: 20, memoryMb: 512 }),
      },
      opts.signal
    );
    driver = exec.driver;
    const out = lastJsonLine(exec);
    if (exec.outcome !== 'ok' || !out || out.fatal) {
      diagnostics.push({ check: 'sandbox', file: null, line: null, message: `Syntax check did not complete (${exec.outcome}${out?.fatal ? `: ${out.fatal}` : ''})` });
      checks.push({ name: 'syntax', status: 'failed', durationMs: Date.now() - t1, sandboxOutcome: exec.outcome });
    } else {
      const found = (out.diagnostics as Diagnostic[]).slice(0, 200);
      diagnostics.push(...found);
      checks.push({ name: 'syntax', status: found.length ? 'failed' : 'passed', durationMs: Date.now() - t1, sandboxOutcome: exec.outcome });
    }
  }

  // 3. tests
  const testFiles = Object.keys(fileMap).filter((p) => p.endsWith('.test.mjs'));
  const t2 = Date.now();
  if (opts.runTests === false || testFiles.length === 0) {
    checks.push({ name: 'tests', status: 'skipped', durationMs: 0 });
  } else {
    const exec = await opts.kiln.exec(
      {
        runId: opts.runId,
        label: 'proofline-tests',
        files: {
          ...fileMap,
          '__proofline/package.json': OWN_PACKAGE,
          '__proofline/runner.mjs': TEST_RUNNER,
          '__proofline/tests.json': JSON.stringify(testFiles),
        },
        entry: '__proofline/runner.mjs',
        limits: resolveLimits({ wallTimeMs: opts.stepTimeoutMs ?? 30_000, cpuSeconds: 20, memoryMb: 256 }),
      },
      opts.signal
    );
    driver = exec.driver;
    const out = lastJsonLine(exec);
    if (exec.outcome !== 'ok' || !out) {
      diagnostics.push({ check: 'sandbox', file: null, line: null, message: `Tests did not complete (${exec.outcome})` });
      checks.push({ name: 'tests', status: 'failed', durationMs: Date.now() - t2, sandboxOutcome: exec.outcome });
    } else {
      tests.passed = out.passed;
      tests.failed = out.failed;
      tests.total = out.passed + out.failed;
      tests.passRate = tests.total ? tests.passed / tests.total : null;
      diagnostics.push(...(out.failures as Diagnostic[]).slice(0, 100));
      checks.push({ name: 'tests', status: out.failed || !tests.total ? 'failed' : 'passed', durationMs: Date.now() - t2, sandboxOutcome: exec.outcome });
    }
  }

  return finish(checks, diagnostics, tests, driver);
}

function finish(checks: Verdict['checks'], diagnostics: Diagnostic[], tests: Verdict['tests'], driver: string | null): Verdict {
  const failedChecks = checks.filter((c) => c.status === 'failed').map((c) => c.name);
  return { passed: failedChecks.length === 0, checks, failedChecks, diagnostics, tests, driver };
}

/** The Proofline tool, registered with the enforcer like any other tool. */
export const prooflineVerifyTool: ToolDefinition<{ files: SourceFile[]; runTests?: boolean; requiredFiles?: string[] }> = {
  name: 'proofline.verify',
  description: 'Verify generated files in isolation: static checks, syntax in Kiln, generated tests in Kiln.',
  schema: z
    .object({
      files: z.array(z.object({ path: z.string().max(300), content: z.string().max(LIMITS.maxTotalBytes) }).strict()).max(LIMITS.maxFiles),
      runTests: z.boolean().optional(),
      requiredFiles: z.array(z.string().max(300)).max(50).optional(),
    })
    .strict(),
  timeoutMs: 70_000,
  costMicroUsd: () => 500,
  dangerous: false,
  idempotent: true,
  execute: (args, ctx) =>
    verifyInIsolation(args.files, {
      kiln: ctx.kiln,
      runId: ctx.runId,
      signal: ctx.signal,
      runTests: args.runTests,
      requiredFiles: args.requiredFiles,
    }),
};
