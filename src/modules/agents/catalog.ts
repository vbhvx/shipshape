import { AgentRegistry, type AgentDefinition } from './registry';
import type { Budgets } from './types';

/**
 * The agents this deployment offers. Each program runs inside Kiln and talks
 * to the enforcer only through ctx (see runner-source.ts).
 */

/**
 * Shipshape's generate → verify → repair loop as an agent: attempt N of M
 * (M = the attempts budget), Proofline verification in isolation after every
 * attempt, and the last verified version kept if a later attempt fails.
 * v1.0.0 asks for a generic repair; v1.1.0 hands the model Proofline's
 * diagnostics, which is the change the evaluation suite measures.
 */
function shipshapeBuilderProgram(sendDiagnostics: boolean): string {
  return String.raw`
const SEND_DIAGNOSTICS = ${sendDiagnostics};
const REQUIRED = ['package.json', 'tsconfig.json', 'src/app/layout.tsx', 'src/app/page.tsx'];

export async function run(ctx) {
  const { prompt, name = 'Generated App', fault = null, baselineVersion = null } = ctx.input || {};
  if (typeof prompt !== 'string' || prompt.length === 0) throw new Error('input.prompt is required');
  const max = ctx.budgets.maxAttempts;
  let files = null, verdict = null, verified = null, attempts = 0;

  for (let n = 1; n <= max; n++) {
    await ctx.attempt();
    attempts = n;
    const reply = n === 1
      ? await ctx.model({ purpose: 'generate_app', prompt, maxOutputTokens: 40000, context: { name, fault } })
      : await ctx.model({
          purpose: 'repair',
          prompt,
          maxOutputTokens: 40000,
          context: { name, fault, files, diagnostics: SEND_DIAGNOSTICS ? verdict.diagnostics : [] },
        });
    let parsed;
    try { parsed = JSON.parse(reply.text); } catch { await ctx.log('attempt ' + n + ': model output was not valid JSON'); continue; }
    files = parsed.files;
    verdict = (await ctx.tool('proofline.verify', { files, runTests: true, requiredFiles: REQUIRED })).content;
    await ctx.log('attempt ' + n + '/' + max + ': ' + (verdict.passed ? 'verified' : 'failed ' + verdict.failedChecks.join(', ')), {
      diagnostics: verdict.diagnostics.length,
    });
    if (verdict.passed) { verified = files; break; }
  }

  if (verified) {
    await ctx.tool('artifact.write', { path: 'app/manifest.json', content: JSON.stringify(verified.map((f) => f.path).sort()) });
  }
  return {
    passed: Boolean(verified),
    attempts,
    files: (verified || files || []).map((f) => f.path).sort(),
    verification: verdict ? { failedChecks: verdict.failedChecks, tests: verdict.tests } : null,
    keptLastGood: verified ? null : baselineVersion,
  };
}
`;
}

/** Demonstrates enforcement in the console: keeps calling the model until a budget stops it. */
const LOOPER_PROGRAM = String.raw`
export async function run(ctx) {
  for (let i = 0; ; i++) {
    await ctx.model({ purpose: 'chat', prompt: 'step ' + i + ' of an agent that never stops', maxOutputTokens: 500 });
  }
}
`;

/** Demonstrates approvals: writes an artifact, then asks to publish it (simulated). */
const PUBLISHER_PROGRAM = String.raw`
export async function run(ctx) {
  await ctx.tool('artifact.write', { path: 'release-notes.md', content: '# Release\n' + (ctx.input && ctx.input.notes || 'No notes.') });
  const res = await ctx.tool('deploy.publish', { target: 'demo', artifactPaths: ['release-notes.md'] });
  return res.content;
}
`;

const BUILDER_BUDGETS: Budgets = {
  maxAttempts: 3,
  maxWallMs: 120_000,
  maxTokens: 600_000,
  maxCostMicroUsd: 1_000_000,
  maxToolCalls: 10,
  maxModelCalls: 5,
  maxOutputBytes: 1_000_000,
};

const SMALL_BUDGETS: Budgets = {
  maxAttempts: 1,
  maxWallMs: 30_000,
  maxTokens: 20_000,
  maxCostMicroUsd: 50_000,
  maxToolCalls: 5,
  maxModelCalls: 8,
  maxOutputBytes: 100_000,
};

export const CATALOG: AgentDefinition[] = [
  {
    name: 'shipshape-builder',
    version: '1.0.0',
    description: 'Shipshape app builder: generate, verify in Proofline, generic repair (up to the attempts budget).',
    program: shipshapeBuilderProgram(false),
    allowedTools: ['proofline.verify', 'artifact.write'],
    approvalRequired: [],
    defaultBudgets: BUILDER_BUDGETS,
    sandboxLimits: { memoryMb: 256 },
  },
  {
    name: 'shipshape-builder',
    version: '1.1.0',
    description: 'As 1.0.0, but repairs with Proofline diagnostics (file and line).',
    program: shipshapeBuilderProgram(true),
    allowedTools: ['proofline.verify', 'artifact.write'],
    approvalRequired: [],
    defaultBudgets: BUILDER_BUDGETS,
    sandboxLimits: { memoryMb: 256 },
  },
  {
    name: 'demo-looper',
    version: '1.0.0',
    description: 'Never stops on its own; shows a budget stopping a runaway agent.',
    program: LOOPER_PROGRAM,
    allowedTools: [],
    approvalRequired: [],
    defaultBudgets: SMALL_BUDGETS,
  },
  {
    name: 'demo-publisher',
    version: '1.0.0',
    description: 'Asks to publish (simulated); waits for a human approval.',
    program: PUBLISHER_PROGRAM,
    allowedTools: ['artifact.write', 'deploy.publish'],
    approvalRequired: ['deploy.publish'],
    defaultBudgets: { ...SMALL_BUDGETS, maxWallMs: 300_000 },
  },
];

export function defaultAgentRegistry(): AgentRegistry {
  const registry = new AgentRegistry();
  for (const def of CATALOG) registry.register(def);
  return registry;
}
