import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { hashValue } from '@/modules/agents/hash';
import type { AgentModelProvider } from '@/modules/agents/model';
import type { ModelRequest, ModelResponse } from '@/modules/agents/types';
import {
  ANTHROPIC_MODEL,
  AnthropicModelProvider,
  AnvilInputError,
  StubModelProvider,
  buildApp,
  selectModel,
  validateApp,
  writeApp,
  detectFeatures,
} from '@/modules/anvil';

/** Wraps a model, letting a test rewrite specific responses. */
function tamper(inner: AgentModelProvider, fn: (purpose: string, nth: number, text: string) => string): AgentModelProvider & { calls: string[] } {
  const counts: Record<string, number> = {};
  const calls: string[] = [];
  return {
    id: 'tampered',
    pricing: inner.pricing,
    calls,
    async generate(req: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
      const res = await inner.generate(req, signal);
      calls.push(req.purpose);
      const n = (counts[req.purpose] = (counts[req.purpose] ?? 0) + 1);
      return { ...res, text: fn(req.purpose, n, res.text) };
    },
  };
}

const REQ = 'A todo list and a counter, with a simple calculator';

describe('Anvil with the stub model (offline)', () => {
  it('builds an approved app that passes every static check', async () => {
    const r = await buildApp({ requirements: REQ, model: new StubModelProvider() });
    expect(r.ok).toBe(true);
    expect(r.reason).toBe('approved');
    expect(r.modelId).toBe('anvil-stub');
    expect(r.plan?.features.map((f) => f.id)).toEqual(['todo-list', 'counter', 'calculator']);
    expect(Object.keys(r.files).sort()).toEqual(['README.md', 'app.js', 'index.html', 'styles.css']);
    expect(r.findings).toEqual([]);
    expect(r.files['index.html']).toContain('data-feature="todo-list"');
    expect(r.usage.modelCalls).toBe(3);
    expect(r.transcript.map((t) => t.role)).toEqual(['planner', 'builder', 'builder', 'builder', 'builder', 'reviewer']);
  });

  it('is deterministic: same requirements, identical output', async () => {
    const a = await buildApp({ requirements: REQ, model: new StubModelProvider() });
    const b = await buildApp({ requirements: REQ, model: new StubModelProvider() });
    expect(hashValue(a.files)).toBe(hashValue(b.files));
    expect(hashValue(a.transcript)).toBe(hashValue(b.transcript));
  });

  it('every feature template compiles and carries its marker', async () => {
    const r = await buildApp({ requirements: 'todo notes counter calculator timer contact form' , model: new StubModelProvider() });
    expect(r.ok).toBe(true);
    expect(r.plan?.features).toHaveLength(6);
    const fb = await buildApp({ requirements: 'Something unusual for my garden club', model: new StubModelProvider() });
    expect(fb.ok).toBe(true);
    expect(fb.plan?.features.map((f) => f.id)).toEqual(['page']);
  });

  it('escapes requirements in the generated HTML and script', async () => {
    const r = await buildApp({ requirements: 'A todo list </script><img src=x onerror=alert(1)> "quoted"', model: new StubModelProvider() });
    expect(r.ok).toBe(true);
    expect(r.files['index.html']).not.toMatch(/<img/);
    expect(r.files['app.js']).not.toContain('</script>');
  });

  it('uses the stub by default when no key is set, Claude when it is', () => {
    expect(selectModel({}).id).toBe('anvil-stub');
    expect(selectModel({ ANTHROPIC_API_KEY: '  ' }).id).toBe('anvil-stub');
    expect(selectModel({ ANTHROPIC_API_KEY: 'sk-ant-test-123456' }).id).toBe(ANTHROPIC_MODEL);
    expect(ANTHROPIC_MODEL).toBe('claude-sonnet-5-5');
  });

  it('rejects empty and oversized requirements', async () => {
    await expect(buildApp({ requirements: '   ' })).rejects.toThrow(AnvilInputError);
    await expect(buildApp({ requirements: 'x'.repeat(4001) })).rejects.toThrow(/4000/);
  });
});

describe('Anvil revision loop and failure cases', () => {
  it('fixes a build that omitted a feature after the reviewer asks for changes', async () => {
    const model = tamper(new StubModelProvider(), (purpose, n, text) => {
      if (purpose !== 'build' || n > 1) return text;
      const files = (JSON.parse(text) as { files: Array<{ path: string; content: string }> }).files;
      return JSON.stringify({ files: files.map((f) => (f.path === 'index.html' ? { ...f, content: f.content.replace('data-feature="counter"', 'data-x="counter"') } : f)) });
    });
    const r = await buildApp({ requirements: REQ, model });
    expect(r.ok).toBe(true);
    expect(model.calls.filter((c) => c === 'build')).toHaveLength(2);
    const changes = r.transcript.find((t) => t.action.type === 'request_changes');
    expect(changes && 'notes' in changes.action && changes.action.notes).toMatch(/feature counter is not in index.html/);
  });

  it('does not report success when the builder never fixes the problem (A-2)', async () => {
    const model = tamper(new StubModelProvider(), (purpose, _n, text) =>
      purpose === 'build' ? text.replace(/data-feature=\\"counter\\"/g, 'data-x=\\"counter\\"') : text
    );
    const r = await buildApp({ requirements: REQ, model });
    expect(r.ok).toBe(false);
    expect(r.reason).not.toBe('approved');
    expect(r.findings.join()).toMatch(/counter/);
  });

  it('a lenient model verdict cannot approve past static findings', async () => {
    const model = tamper(new StubModelProvider(), (purpose, _n, text) => {
      if (purpose === 'review') return JSON.stringify({ verdict: 'approve', notes: 'looks great' });
      if (purpose === 'build') return text.replace('href=\\"styles.css\\"', 'href=\\"missing.css\\"');
      return text;
    });
    const r = await buildApp({ requirements: REQ, model });
    expect(r.ok).toBe(false);
    expect(r.transcript.some((t) => t.action.type === 'approve')).toBe(false);
  });

  it('ends cleanly when the model returns garbage', async () => {
    const garbage: AgentModelProvider = { id: 'garbage', pricing: { inputMicroUsdPer1k: 0, outputMicroUsdPer1k: 0 }, generate: async () => ({ text: 'lol no', usage: { inputTokens: 1, outputTokens: 1 } }) };
    const r = await buildApp({ requirements: REQ, model: garbage });
    expect(r.ok).toBe(false);
    expect(['stalled', 'role_turn_limit', 'max_turns', 'budget']).toContain(r.reason);
    expect(r.plan).toBeNull();
    expect(Object.keys(r.files)).toEqual([]);
  });

  it('refuses unsafe file paths from the model and writes nothing outside the workspace', async () => {
    const model = tamper(new StubModelProvider(), (purpose, _n, text) => (purpose === 'build' ? JSON.stringify({ files: [{ path: '../../etc/evil', content: 'x' }] }) : text));
    const r = await buildApp({ requirements: REQ, model });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('violations');
    expect(Object.keys(r.files)).toEqual([]);
    expect(r.transcript.some((t) => t.refusal === 'unsafe path')).toBe(true);
  });

  it('stops at the model-call budget and never calls the model past it', async () => {
    const model = tamper(new StubModelProvider(), (_p, _n, t) => t);
    const r = await buildApp({ requirements: REQ, model, rules: { maxModelCalls: 2 } });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('budget');
    expect(model.calls).toHaveLength(2);
  });

  it('honours the turn limit', async () => {
    const r = await buildApp({ requirements: REQ, model: new StubModelProvider(), rules: { maxTurns: 3 } });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('max_turns');
    expect(r.turns).toBe(3);
  });

  it('honours an abort signal', async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await buildApp({ requirements: REQ, model: new StubModelProvider(), signal: ac.signal });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('aborted');
  });
});

describe('Anvil validation and output', () => {
  const plan = { title: 't', requirements: 'r', features: [{ id: 'counter', description: 'd' }], files: [] };
  const good = '<!doctype html><html><body><section data-feature="counter"></section><script src="app.js"></script></body></html>';

  it('flags missing files, external resources, inline handlers, unsafe code and syntax errors', () => {
    expect(validateApp({ 'index.html': good, 'app.js': 'var a = 1;' }, plan)).toEqual([]);
    expect(validateApp({}, plan)).toEqual(['index.html is missing']);
    expect(validateApp({ 'index.html': good }, plan).join()).toMatch(/app.js is referenced but missing/);
    expect(validateApp({ 'index.html': good.replace('app.js', 'https://cdn.example/x.js') }, plan).join()).toMatch(/external/);
    expect(validateApp({ 'index.html': good.replace('<section', '<section onclick="x()"'), 'app.js': '' }, plan).join()).toMatch(/inline event/);
    expect(validateApp({ 'index.html': good + '<script>1</script>', 'app.js': '' }, plan).join()).toMatch(/inline scripts/);
    expect(validateApp({ 'index.html': good, 'app.js': 'eval("1")' }, plan).join()).toMatch(/eval/);
    expect(validateApp({ 'index.html': good, 'app.js': 'fetch("/x")' }, plan).join()).toMatch(/network/);
    expect(validateApp({ 'index.html': good, 'app.js': 'var = ;' }, plan).join()).toMatch(/does not parse/);
  });

  it('never executes generated code while validating', () => {
    (globalThis as { __anvilRan?: boolean }).__anvilRan = false;
    validateApp({ 'index.html': good, 'app.js': 'globalThis.__anvilRan = true;' }, plan);
    expect((globalThis as { __anvilRan?: boolean }).__anvilRan).toBe(false);
  });

  it('writes into an empty directory, refuses a non-empty one, and never escapes it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anvil-'));
    try {
      const out = path.join(dir, 'app');
      writeApp(out, { 'index.html': 'a', 'src/x.js': 'b' });
      expect(fs.readFileSync(path.join(out, 'src/x.js'), 'utf-8')).toBe('b');
      expect(() => writeApp(out, { 'index.html': 'c' })).toThrow(/not empty/);
      writeApp(out, { 'index.html': 'c' }, true);
      expect(fs.readFileSync(path.join(out, 'index.html'), 'utf-8')).toBe('c');
      expect(() => writeApp(path.join(dir, 'other'), { '../escape.txt': 'x' })).toThrow(/unsafe path/);
      expect(fs.existsSync(path.join(dir, 'escape.txt'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('buildApp writes only when approved', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anvil-'));
    try {
      const ok = await buildApp({ requirements: REQ, model: new StubModelProvider(), outDir: path.join(dir, 'ok') });
      expect(ok.outDir).toBe(path.join(dir, 'ok'));
      expect(fs.existsSync(path.join(dir, 'ok', 'index.html'))).toBe(true);
      const bad = await buildApp({ requirements: REQ, model: new StubModelProvider(), outDir: path.join(dir, 'bad'), rules: { maxTurns: 2 } });
      expect(bad.outDir).toBeNull();
      expect(fs.existsSync(path.join(dir, 'bad'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects features from keywords', () => {
    expect(detectFeatures('a stopwatch').map((f) => f.id)).toEqual(['timer']);
  });
});

describe('AnthropicModelProvider (mocked fetch only)', () => {
  const req: ModelRequest = { purpose: 'plan', prompt: 'hello', maxOutputTokens: 100 };

  it('calls the Messages API with the right model and headers and parses the reply', async () => {
    let seen: { url: string; init: { headers: Record<string, string>; body: string } } | undefined;
    const p = new AnthropicModelProvider('sk-ant-test-abcdefghijklmnop', async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 11, output_tokens: 5 } }) };
    });
    const res = await p.generate(req, new AbortController().signal);
    expect(res).toEqual({ text: '{"a":1}', usage: { inputTokens: 11, outputTokens: 5 } });
    expect(seen!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen!.init.headers['x-api-key']).toBe('sk-ant-test-abcdefghijklmnop');
    const body = JSON.parse(seen!.init.body);
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.max_tokens).toBe(100);
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
    expect(seen!.init.body).not.toContain('sk-ant');
  });

  it('maps HTTP and network failures to ModelUnavailableError without leaking the key', async () => {
    const key = 'sk-ant-test-abcdefghijklmnop';
    for (const status of [429, 500, 401]) {
      const p = new AnthropicModelProvider(key, async () => ({ ok: false, status, json: async () => ({}) }));
      const err = await p.generate(req, new AbortController().signal).catch((e) => e);
      expect(err.name).toBe('ModelUnavailableError');
      expect(err.message).toContain(String(status));
      expect(String(err.message)).not.toContain(key);
    }
    const net = new AnthropicModelProvider(key, async () => { throw new Error(`connect failed for ${key}`); });
    const err = await net.generate(req, new AbortController().signal).catch((e) => e);
    expect(err.name).toBe('ModelUnavailableError');
    expect(err.message).not.toContain(key);
  });

  it('drives a full build through the real-provider path and never puts the key in the result', async () => {
    const key = 'sk-ant-test-abcdefghijklmnop';
    const stub = new StubModelProvider();
    const p = new AnthropicModelProvider(key, async (_url, init) => {
      const body = JSON.parse(init.body);
      expect(body.model).toBe('claude-sonnet-5-5');
      // The mocked "Claude" answers by delegating to the stub on the prompt's purpose.
      const prompt: string = body.messages[0].content;
      const purpose = prompt.startsWith('Plan') ? 'plan' : prompt.startsWith('Build') ? 'build' : 'review';
      const ctxMatch = purpose === 'plan' ? { requirements: prompt.split('Requirements:\n')[1] } : purpose === 'build' ? { plan: JSON.parse(prompt.split('Plan:\n')[1].split('\n')[0]) } : { findings: [] };
      const r = await stub.generate({ purpose, prompt, maxOutputTokens: 8000, context: ctxMatch }, new AbortController().signal);
      return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: `Here you go:\n${r.text}` }], usage: { input_tokens: 10, output_tokens: 10 } }) };
    });
    const r = await buildApp({ requirements: REQ, model: p });
    expect(r.ok).toBe(true);
    expect(r.modelId).toBe('claude-sonnet-5-5');
    expect(JSON.stringify(r)).not.toContain(key);
  });
});
