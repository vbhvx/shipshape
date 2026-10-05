import type { ExecutionLimits } from '@/modules/kiln';
import type { Budgets, ModelRequest } from './types';

/**
 * Agent definitions. An agent is a versioned program plus a policy:
 * which tools it may call (allow-list) and which of those need a human
 * approval before they run (blueprint §7 tool permission model).
 */

export interface AgentContext {
  input: any;
  seed: number;
  budgets: Budgets;
  random(): number;
  model(request: ModelRequest): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number } }>;
  tool(name: string, args: unknown): Promise<{ tool: string; untrusted: true; content: any }>;
  attempt(): Promise<{ attempt: number; max: number }>;
  log(message: string, data?: unknown): Promise<void>;
}

export interface AgentDefinition {
  name: string;
  version: string;
  description: string;
  /**
   * ESM source exporting `async function run(ctx)`. Executed inside Kiln:
   * the agent process has no network, no secrets and no provider handles; it
   * can only talk to the enforcer over stdio.
   */
  program?: string;
  /**
   * Trusted in-process implementation, for platform-owned test agents only.
   * Same ctx contract and the same enforcer, but no OS isolation, so it must
   * never be used for agent code that is not part of this repository.
   */
  inProcess?: (ctx: AgentContext) => Promise<unknown>;
  allowedTools: string[];
  approvalRequired: string[];
  defaultBudgets: Budgets;
  sandboxLimits?: Partial<Omit<ExecutionLimits, 'network' | 'allowSubprocesses'>>;
}

export class AgentRegistry {
  private agents = new Map<string, AgentDefinition>();

  register(def: AgentDefinition): this {
    if (!def.program && !def.inProcess) throw new Error(`Agent ${def.name}@${def.version} has no program`);
    for (const tool of def.approvalRequired) {
      if (!def.allowedTools.includes(tool)) throw new Error(`Approval rule for ${tool} names a tool that is not allowed`);
    }
    this.agents.set(`${def.name}@${def.version}`, def);
    return this;
  }

  get(name: string, version: string): AgentDefinition | undefined {
    return this.agents.get(`${name}@${version}`);
  }

  latest(name: string): AgentDefinition | undefined {
    return this.list()
      .filter((a) => a.name === name)
      .sort((a, b) => compareVersions(b.version, a.version))[0];
  }

  list(): AgentDefinition[] {
    return [...this.agents.values()];
  }
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
