import { estimateTokens, ModelUnavailableError, type AgentModelProvider, type ModelPricing } from '@/modules/agents/model';
import { utf8Bytes } from '@/modules/agents/hash';
import type { ModelRequest, ModelResponse } from '@/modules/agents/types';
import { buildFiles, detectFeatures, titleFrom, type Plan } from './templates';

export const ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const API_URL = 'https://api.anthropic.com/v1/messages';

/** Estimated list prices (micro-USD per 1k tokens), used only for budgeting. */
const ESTIMATED_PRICING: ModelPricing = { inputMicroUsdPer1k: 3000, outputMicroUsdPer1k: 15000 };

export interface AnvilContext {
  requirements?: string;
  plan?: Plan;
  feedback?: string;
  files?: Record<string, string>;
  findings?: string[];
}

/**
 * Deterministic offline model. It answers the three Anvil purposes (`plan`,
 * `build`, `review`) from templates; no clock, no randomness, no network.
 */
export class StubModelProvider implements AgentModelProvider {
  readonly id = 'anvil-stub';
  readonly pricing: ModelPricing = { inputMicroUsdPer1k: 0, outputMicroUsdPer1k: 0 };

  async generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    const ctx = (request.context ?? {}) as AnvilContext;
    let text: string;
    switch (request.purpose) {
      case 'plan': {
        const requirements = ctx.requirements ?? '';
        const features = detectFeatures(requirements);
        const plan: Plan = { title: titleFrom(requirements), requirements, features, files: ['index.html', 'styles.css', 'app.js', 'README.md'] };
        text = JSON.stringify(plan);
        break;
      }
      case 'build': {
        const files = ctx.plan ? buildFiles(ctx.plan) : [];
        text = JSON.stringify({ files });
        break;
      }
      case 'review': {
        const findings = ctx.findings ?? [];
        text = JSON.stringify(findings.length ? { verdict: 'changes', notes: findings.join('; ') } : { verdict: 'approve', notes: 'all planned features present and checks pass' });
        break;
      }
      default:
        text = '{}';
    }
    const cap = request.maxOutputTokens * 4;
    if (utf8Bytes(text) > cap) text = Buffer.from(text).subarray(0, cap).toString('utf-8');
    return { text, usage: { inputTokens: estimateTokens(request.prompt), outputTokens: Math.min(estimateTokens(text), request.maxOutputTokens) } };
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** Real model over the Messages API. The key is held privately and only sent as a header. */
export class AnthropicModelProvider implements AgentModelProvider {
  readonly id = ANTHROPIC_MODEL;
  readonly pricing = ESTIMATED_PRICING;
  readonly #apiKey: string;

  constructor(
    apiKey: string,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike
  ) {
    this.#apiKey = apiKey;
  }

  async generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
    let res;
    try {
      res = await this.fetchImpl(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.#apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: ANTHROPIC_MODEL,
          max_tokens: request.maxOutputTokens,
          system: 'You are one specialist in a small team that builds static web apps. Reply with JSON only, no prose and no code fences.',
          messages: [{ role: 'user', content: request.prompt }],
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ModelUnavailableError(`Anthropic request failed: ${(err as Error).name}`);
    }
    if (!res.ok) throw new ModelUnavailableError(`Anthropic returned HTTP ${res.status}`, res.status === 429 || res.status >= 500);
    const body = (await res.json()) as { content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    const text = (body.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    return { text, usage: { inputTokens: body.usage?.input_tokens ?? estimateTokens(request.prompt), outputTokens: body.usage?.output_tokens ?? estimateTokens(text) } };
  }
}

export function selectModel(env: Record<string, string | undefined> = process.env, fetchImpl?: FetchLike): AgentModelProvider {
  const key = env.ANTHROPIC_API_KEY?.trim();
  return key ? new AnthropicModelProvider(key, fetchImpl) : new StubModelProvider();
}
