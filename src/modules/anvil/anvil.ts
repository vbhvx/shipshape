import fs from 'fs';
import path from 'path';
import type { AgentModelProvider } from '@/modules/agents/model';
import { Guild, checkWritePath, type EndReason, type GuildRules, type Turn } from '@/modules/guild';
import { createBuilder, createPlanner, createReviewer, latestPlan } from './members';
import { selectModel } from './models';
import type { Plan } from './templates';
import { validateApp } from './validate';

export class AnvilInputError extends Error {}

export const ANVIL_RULES: GuildRules = {
  maxTurns: 24,
  maxTurnsPerRole: { planner: 6, builder: 16, reviewer: 6 },
  maxViolations: 3,
  maxStalledTurns: 4,
  sequence: ['planner', 'builder', 'reviewer'],
  requireApproval: true,
  endOnApprove: true,
  maxModelCalls: 12,
  maxTokens: 150_000,
  maxFiles: 12,
  maxFileBytes: 100_000,
};

export interface BuildAppOptions {
  requirements: string;
  /** Defaults to `selectModel(process.env)`: the stub offline, Claude when ANTHROPIC_API_KEY is set. */
  model?: AgentModelProvider;
  rules?: Partial<GuildRules>;
  outDir?: string;
  overwrite?: boolean;
  signal?: AbortSignal;
}

export interface BuildAppResult {
  /** True only when the reviewer approved and the final static checks are clean. */
  ok: boolean;
  reason: EndReason;
  detail: string | null;
  modelId: string;
  plan: Plan | null;
  files: Record<string, string>;
  findings: string[];
  transcript: Turn[];
  turns: number;
  usage: { modelCalls: number; tokens: number };
  outDir: string | null;
}

export async function buildApp(options: BuildAppOptions): Promise<BuildAppResult> {
  const requirements = (options.requirements ?? '').trim();
  if (!requirements) throw new AnvilInputError('Requirements are empty');
  if (requirements.length > 4000) throw new AnvilInputError('Requirements are longer than 4000 characters');
  const model = options.model ?? selectModel();

  const guild = new Guild({
    members: [createPlanner(requirements), createBuilder(), createReviewer()],
    rules: { ...ANVIL_RULES, ...options.rules },
    model,
    signal: options.signal,
  });
  const result = await guild.run();

  const plan = latestPlan({ transcript: result.transcript } as never);
  const findings = plan ? validateApp(result.files, plan) : ['no plan was produced'];
  const ok = result.reason === 'approved' && result.approved && findings.length === 0;
  let outDir: string | null = null;
  if (ok && options.outDir) outDir = writeApp(options.outDir, result.files, options.overwrite ?? false);

  return {
    ok,
    reason: result.reason,
    detail: result.detail,
    modelId: model.id,
    plan,
    files: result.files,
    findings,
    transcript: result.transcript,
    turns: result.turns,
    usage: result.usage,
    outDir,
  };
}

/** Writes files under `outDir` only; refuses a non-empty directory unless `overwrite`. */
export function writeApp(outDir: string, files: Record<string, string>, overwrite = false): string {
  const root = path.resolve(outDir);
  for (const p of Object.keys(files)) {
    const bad = checkWritePath(p);
    if (bad) throw new AnvilInputError(`Refusing to write ${p}: ${bad}`);
  }
  if (fs.existsSync(root)) {
    if (!fs.statSync(root).isDirectory()) throw new AnvilInputError(`${root} is not a directory`);
    if (!overwrite && fs.readdirSync(root).length > 0) throw new AnvilInputError(`${root} is not empty (use overwrite)`);
  }
  for (const [p, content] of Object.entries(files)) {
    const target = path.resolve(root, p);
    if (!target.startsWith(root + path.sep)) throw new AnvilInputError(`Refusing to write outside ${root}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf-8');
  }
  return root;
}
