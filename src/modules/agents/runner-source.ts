/**
 * The runner that hosts an agent program inside Kiln.
 *
 * Protocol (JSON lines over stdio):
 *   host  → agent  {t:'init', input, seed, budgets}
 *   agent → host   {t:'call', id, kind:'model'|'tool'|'attempt'|'log', ...}
 *   host  → agent  {t:'reply', id, ok, value | error}
 *   agent → host   {t:'result', value} | {t:'error', message, code}
 *
 * stdout is reserved for the protocol, so console output goes to stderr. The
 * runner gives the agent a seeded PRNG; agents must use ctx.random() rather
 * than Math.random() or the clock if they want replays to match.
 */
export const RUNNER_SOURCE = String.raw`
import readline from 'node:readline';

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
  console[k] = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
}

let nextId = 0;
const pending = new Map();
let resolveInit;
const initReceived = new Promise((r) => { resolveInit = r; });

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.t === 'init') return resolveInit(m);
  if (m.t === 'reply') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.value);
    else p.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
  }
});

function call(kind, body) {
  const id = ++nextId;
  send({ t: 'call', id, kind, ...body });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

const init = await initReceived;
let s = (init.seed >>> 0) || 1;
const random = () => {
  s = (s + 0x6D2B79F5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ctx = Object.freeze({
  input: init.input,
  seed: init.seed,
  budgets: init.budgets,
  random,
  model: (request) => call('model', { request }),
  tool: (name, args) => call('tool', { name, args }),
  attempt: () => call('attempt', {}),
  log: (message, data) => call('log', { message, data }).then(() => undefined),
});

const finish = (m) => process.stdout.write(JSON.stringify(m) + '\n', () => process.exit(0));
try {
  const { run } = await import('./agent.mjs');
  const value = await run(ctx);
  finish({ t: 'result', value: value === undefined ? null : value });
} catch (e) {
  finish({ t: 'error', message: String((e && e.message) || e), code: (e && e.code) || null });
}
`;
