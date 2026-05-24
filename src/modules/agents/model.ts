import { utf8Bytes } from './hash';
import type { ModelRequest, ModelResponse } from './types';

/**
 * Model access for agents. Agents never hold a provider: they send model
 * requests to the enforcer, which reserves budget and calls the provider.
 * Providers never receive secrets (requests are built by sandboxed agents
 * that have none).
 */

export interface ModelPricing {
  inputMicroUsdPer1k: number;
  outputMicroUsdPer1k: number;
}

export interface AgentModelProvider {
  readonly id: string;
  readonly pricing: ModelPricing;
  generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse>;
}

export class ModelUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryable = true
  ) {
    super(message);
    this.name = 'ModelUnavailableError';
  }
}

/**
 * Upper bound on input tokens: byte-level BPE tokenizers emit at most one
 * token per UTF-8 byte, so bytes are a safe reservation.
 */
export function inputTokenBound(request: ModelRequest): number {
  return utf8Bytes(request.prompt) + (request.context === undefined ? 0 : utf8Bytes(JSON.stringify(request.context)));
}

/** Rough token count used by local providers (≈4 bytes per token), never above the bound. */
export function estimateTokens(text: string): number {
  return Math.ceil(utf8Bytes(text) / 4);
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Deterministic stand-in for an LLM: a handler maps each request to a reply.
 * Used by tests (all LLM calls in tests are mocked) and by demo agents. It
 * truncates output at `maxOutputTokens` the way a real provider does.
 */
export class ScriptedModelProvider implements AgentModelProvider {
  readonly id: string;
  readonly pricing: ModelPricing;
  invocations = 0;
  readonly log: Array<{ at: number; request: ModelRequest; aborted?: boolean }> = [];

  constructor(
    private readonly handler: (request: ModelRequest, index: number) => string | Promise<string>,
    private readonly options: { id?: string; pricing?: ModelPricing; latencyMs?: number } = {}
  ) {
    this.id = options.id ?? 'scripted';
    this.pricing = options.pricing ?? { inputMicroUsdPer1k: 100, outputMicroUsdPer1k: 400 };
  }

  async generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
    const index = this.invocations++;
    const entry: { at: number; request: ModelRequest; aborted?: boolean } = { at: Date.now(), request };
    this.log.push(entry);
    try {
      if (this.options.latencyMs) await abortableSleep(this.options.latencyMs, signal);
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
    } catch (err) {
      entry.aborted = true;
      throw err;
    }
    let text = await this.handler(request, index);
    const maxBytes = request.maxOutputTokens * 4;
    if (utf8Bytes(text) > maxBytes) text = Buffer.from(text, 'utf-8').subarray(0, maxBytes).toString('utf-8');
    const inputTokens = Math.min(estimateTokens(request.prompt) + estimateTokens(JSON.stringify(request.context ?? null)), inputTokenBound(request));
    const outputTokens = Math.min(estimateTokens(text), request.maxOutputTokens);
    return { text, usage: { inputTokens, outputTokens } };
  }
}
