import type { z } from 'zod';
import type { Kiln } from '@/modules/kiln';
import type { ControlTowerStore } from './store/types';

/**
 * Tool interface (blueprint §6): `{ name, schema, timeout, cost_model }`,
 * registered with the enforcer. Tools run on the platform side of the
 * enforcer; any tool that executes untrusted code does so through Kiln.
 */

export interface ToolContext {
  runId: string;
  callId: number;
  signal: AbortSignal;
  kiln: Kiln;
  store: ControlTowerStore;
}

export interface ToolDefinition<A = any> {
  name: string;
  description: string;
  schema: z.ZodType<A>;
  timeoutMs: number;
  /** Cost charged against the run's spend budget, in micro-USD. */
  costMicroUsd(args: A): number;
  /** Bytes charged against the run's output budget (artifacts). */
  outputBytes?(args: A): number;
  /** Consequential actions; the enforcer requires approval when the agent's policy says so. */
  dangerous: boolean;
  /** Safe to execute again after a worker crash (no external effect). */
  idempotent: boolean;
  execute(args: A, ctx: ToolContext): Promise<unknown>;
}

export class ToolRegistry {
  private tools = new Map<string, ToolDefinition>();

  register(def: ToolDefinition): this {
    if (this.tools.has(def.name)) throw new Error(`Tool ${def.name} already registered`);
    this.tools.set(def.name, def);
    return this;
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }
}
