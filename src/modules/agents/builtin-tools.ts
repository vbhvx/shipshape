import { z } from 'zod';
import { newId } from '@/lib/ids';
import { resolveLimits } from '@/modules/kiln';
import { validateSafePath } from '@/server/security/safe-paths';
import { hashValue, utf8Bytes } from './hash';
import { ToolRegistry, type ToolDefinition } from './tools';

/**
 * Tools every deployment registers. None touches a real external system:
 * code runs in Kiln, artifacts go to the run's own storage, and "publish" is
 * a simulated consequential action that exists to exercise approvals.
 */

const MAX_TOOL_OUTPUT = 16_384;
const clip = (s: string) => (s.length > MAX_TOOL_OUTPUT ? `${s.slice(0, MAX_TOOL_OUTPUT)}…[truncated]` : s);

export const kilnExecTool: ToolDefinition<{ code: string; stdin?: string; timeoutMs?: number; memoryMb?: number }> = {
  name: 'kiln.exec',
  description: 'Run a JavaScript (ESM) program in the Kiln sandbox: no network, no secrets, resource-limited.',
  schema: z
    .object({
      code: z.string().min(1).max(200_000),
      stdin: z.string().max(100_000).optional(),
      timeoutMs: z.number().int().min(100).max(30_000).optional(),
      memoryMb: z.number().int().min(32).max(512).optional(),
    })
    .strict(),
  timeoutMs: 35_000,
  costMicroUsd: () => 200,
  dangerous: false,
  idempotent: true,
  async execute(args, ctx) {
    const result = await ctx.kiln.exec(
      {
        runId: ctx.runId,
        label: `exec-${ctx.callId}`,
        files: { 'main.mjs': args.code },
        entry: 'main.mjs',
        stdin: args.stdin,
        limits: resolveLimits({ wallTimeMs: args.timeoutMs ?? 10_000, memoryMb: args.memoryMb ?? 128, cpuSeconds: 10 }),
      },
      ctx.signal
    );
    return {
      outcome: result.outcome,
      exitCode: result.exitCode,
      stdout: clip(result.stdout),
      stderr: clip(result.stderr),
      durationMs: result.durationMs,
      driver: result.driver,
    };
  },
};

export const artifactWriteTool: ToolDefinition<{ path: string; content: string }> = {
  name: 'artifact.write',
  description: "Store a file as one of this run's artifacts. Counts against the output-size budget.",
  schema: z
    .object({ path: z.string().min(1).max(300), content: z.string().max(5_000_000) })
    .strict()
    .refine((a) => validateSafePath(a.path).isValid, { message: 'unsafe path' }),
  timeoutMs: 10_000,
  costMicroUsd: () => 10,
  outputBytes: (args) => utf8Bytes(args.content),
  dangerous: false,
  idempotent: true,
  async execute(args, ctx) {
    const hash = hashValue(args.content);
    await ctx.store.addArtifact({
      id: newId('art'),
      runId: ctx.runId,
      path: validateSafePath(args.path).normalizedPath,
      hash,
      sizeBytes: utf8Bytes(args.content),
      content: args.content,
    });
    return { path: args.path, hash, sizeBytes: utf8Bytes(args.content) };
  },
};

export const deployPublishTool: ToolDefinition<{ target: 'demo'; artifactPaths: string[]; note?: string }> = {
  name: 'deploy.publish',
  description: 'SIMULATED publish of run artifacts to a demo target. Consequential by policy: requires approval.',
  schema: z
    .object({
      target: z.literal('demo'),
      artifactPaths: z.array(z.string().max(300)).max(500),
      note: z.string().max(500).optional(),
    })
    .strict(),
  timeoutMs: 10_000,
  costMicroUsd: () => 1_000,
  dangerous: true,
  idempotent: false,
  async execute(args, ctx) {
    const artifacts = await ctx.store.listArtifacts(ctx.runId);
    const missing = args.artifactPaths.filter((p) => !artifacts.some((a) => a.path === p));
    if (missing.length) throw new Error(`Unknown artifacts: ${missing.join(', ')}`);
    return { simulated: true, target: args.target, published: args.artifactPaths.length, url: `simulated://demo/${ctx.runId}` };
  },
};

export function builtinTools(extra: ToolDefinition[] = []): ToolRegistry {
  const registry = new ToolRegistry().register(kilnExecTool).register(artifactWriteTool).register(deployPublishTool);
  for (const tool of extra) registry.register(tool);
  return registry;
}
