import { createPlanFromPrompt } from '@/modules/planning/planning-engine';
import { generateProjectFiles } from '@/modules/generation/generator';
import { abortableSleep, estimateTokens, type AgentModelProvider, type ModelPricing } from './model';
import type { ModelRequest, ModelResponse } from './types';

/**
 * Shipshape's deterministic generation engine behind the agent model
 * interface, so the app builder can run as a governed agent without an API
 * key. It is a stand-in for an LLM: same request, same reply.
 *
 * Purposes:
 *   generate_app  context { name, fault? } → { files }
 *   repair        context { name, fault?, files, diagnostics } → { files }
 *
 * `fault` injects a known defect (the evaluation suite uses these, mirroring
 * Shipshape's failure fixtures). Repair regenerates any file a diagnostic
 * names and normalizes JSON; with no diagnostics it can only do the JSON
 * pass, which is why an agent that withholds diagnostics repairs less.
 *
 * Pricing is synthetic (no money is spent); it exists so cost budgets have
 * something to count.
 */

export type Fault = 'json_trailing_comma' | 'tsx_syntax' | 'failing_test' | 'unrepairable' | null;

interface File {
  path: string;
  content: string;
}

const SMOKE_TEST_PATH = 'tests/smoke.test.mjs';

function smokeTest(expectedName: string): string {
  return [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import fs from 'node:fs';",
    "const read = (p) => fs.readFileSync(p, 'utf8');",
    `test('package name matches the app', () => { assert.equal(JSON.parse(read('package.json')).name, ${JSON.stringify(expectedName)}); });`,
    "test('home page exports a component', () => { assert.match(read('src/app/page.tsx'), /export default function/); });",
    "test('layout wraps children', () => { assert.match(read('src/app/layout.tsx'), /children/); });",
    '',
  ].join('\n');
}

async function cleanFiles(prompt: string, name: string): Promise<File[]> {
  const plan = await createPlanFromPrompt('agent', name, prompt);
  const files = await generateProjectFiles(plan, plan.specification);
  const out = files.map((f) => ({ path: f.path, content: f.content }));
  const pkgName = JSON.parse(out.find((f) => f.path === 'package.json')!.content).name as string;
  out.push({ path: SMOKE_TEST_PATH, content: smokeTest(pkgName) });
  return out;
}

function inject(files: File[], fault: Fault): File[] {
  return files.map((f) => {
    if (fault === 'json_trailing_comma' && f.path === 'package.json') return { ...f, content: f.content.replace(/\n}\s*$/, ',\n}\n') };
    if (fault === 'tsx_syntax' && f.path === 'src/app/page.tsx') return { ...f, content: f.content.replace(/<\/main>/, '</section>') };
    if (fault === 'failing_test' && f.path === SMOKE_TEST_PATH) return { ...f, content: f.content.replace(/assert\.equal\(JSON\.parse\(read\('package\.json'\)\)\.name, "[^"]*"\)/, 'assert.equal(JSON.parse(read(\'package.json\')).name, "not-the-app")') };
    if (fault === 'unrepairable' && f.path === 'tsconfig.json') return { ...f, content: '\u0000\u0001 not json {{{' };
    return f;
  });
}

function normalizeJson(content: string): string {
  return content.replace(/,\s*,+/g, ',').replace(/,\s*([}\]])/g, '$1');
}

export class ShipshapeDeterministicModel implements AgentModelProvider {
  readonly id = 'shipshape-deterministic';
  readonly pricing: ModelPricing = { inputMicroUsdPer1k: 300, outputMicroUsdPer1k: 1200 };

  constructor(private readonly latencyMs = 0) {}

  async generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
    if (this.latencyMs) await abortableSleep(this.latencyMs, signal);
    const ctx = (request.context ?? {}) as { name?: string; fault?: Fault; files?: File[]; diagnostics?: Array<{ file?: string | null; check?: string }> };
    const name = ctx.name || 'Generated App';
    let files: File[];

    if (request.purpose === 'generate_app') {
      files = inject(await cleanFiles(request.prompt, name), ctx.fault ?? null);
    } else if (request.purpose === 'repair') {
      const clean = await cleanFiles(request.prompt, name);
      const named = new Set((ctx.diagnostics ?? []).map((d) => (d.check === 'tests' ? SMOKE_TEST_PATH : d.file)).filter(Boolean) as string[]);
      files = (ctx.files ?? []).map((f) => {
        if (named.has(f.path)) {
          const fresh = clean.find((c) => c.path === f.path);
          // The 'unrepairable' fault models a defect the generator keeps reproducing.
          if (fresh) return ctx.fault === 'unrepairable' && f.path === 'tsconfig.json' ? f : fresh;
        }
        return f.path.endsWith('.json') ? { ...f, content: normalizeJson(f.content) } : f;
      });
    } else {
      files = [];
    }

    let text = JSON.stringify({ files });
    if (estimateTokens(text) > request.maxOutputTokens) text = text.slice(0, request.maxOutputTokens * 4); // truncated, like a real model
    return {
      text,
      usage: { inputTokens: estimateTokens(request.prompt) + estimateTokens(JSON.stringify(request.context ?? null)), outputTokens: estimateTokens(text) },
    };
  }
}
