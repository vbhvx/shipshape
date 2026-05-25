export interface Feature {
  id: string;
  description: string;
}

export interface Plan {
  title: string;
  requirements: string;
  features: Feature[];
  files: string[];
}

interface Template {
  id: string;
  description: string;
  keywords: RegExp;
  html: string;
  js: string;
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const TEMPLATES: Template[] = [
  {
    id: 'todo-list',
    description: 'Add, complete and remove tasks; tasks persist in the browser',
    keywords: /\b(todo|to-do|task|tasks|checklist)\b/i,
    html: `<section data-feature="todo-list"><h2>Tasks</h2>
  <form id="todo-form"><input id="todo-input" type="text" placeholder="New task" aria-label="New task" required><button type="submit">Add</button></form>
  <ul id="todo-list"></ul></section>`,
    js: `function initTodo(root) {
  var form = root.querySelector('#todo-form'), input = root.querySelector('#todo-input'), list = root.querySelector('#todo-list');
  var items = load('todo-items', []);
  function render() {
    list.textContent = '';
    items.forEach(function (item, i) {
      var li = document.createElement('li');
      var box = document.createElement('input'); box.type = 'checkbox'; box.checked = item.done;
      box.addEventListener('change', function () { item.done = box.checked; save('todo-items', items); render(); });
      var span = document.createElement('span'); span.textContent = item.text; if (item.done) span.className = 'done';
      var del = document.createElement('button'); del.type = 'button'; del.textContent = 'Remove';
      del.addEventListener('click', function () { items.splice(i, 1); save('todo-items', items); render(); });
      li.append(box, span, del); list.append(li);
    });
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); var t = input.value.trim(); if (!t) return; items.push({ text: t, done: false }); input.value = ''; save('todo-items', items); render(); });
  render();
}`,
  },
  {
    id: 'counter',
    description: 'A counter with increment, decrement and reset',
    keywords: /\b(counter|count|tally)\b/i,
    html: `<section data-feature="counter"><h2>Counter</h2>
  <p class="big" id="counter-value" aria-live="polite">0</p>
  <button type="button" id="counter-dec">-</button> <button type="button" id="counter-inc">+</button> <button type="button" id="counter-reset">Reset</button></section>`,
    js: `function initCounter(root) {
  var n = Number(load('counter-value', 0)) || 0, out = root.querySelector('#counter-value');
  function show() { out.textContent = String(n); save('counter-value', n); }
  root.querySelector('#counter-inc').addEventListener('click', function () { n++; show(); });
  root.querySelector('#counter-dec').addEventListener('click', function () { n--; show(); });
  root.querySelector('#counter-reset').addEventListener('click', function () { n = 0; show(); });
  show();
}`,
  },
  {
    id: 'notes',
    description: 'Write and keep short notes in the browser',
    keywords: /\b(note|notes|journal|memo|diary)\b/i,
    html: `<section data-feature="notes"><h2>Notes</h2>
  <form id="notes-form"><textarea id="notes-text" rows="3" aria-label="Note" required></textarea><button type="submit">Save note</button></form>
  <ul id="notes-list"></ul></section>`,
    js: `function initNotes(root) {
  var form = root.querySelector('#notes-form'), text = root.querySelector('#notes-text'), list = root.querySelector('#notes-list');
  var notes = load('notes-items', []);
  function render() { list.textContent = ''; notes.forEach(function (n) { var li = document.createElement('li'); li.textContent = n; list.append(li); }); }
  form.addEventListener('submit', function (e) { e.preventDefault(); var t = text.value.trim(); if (!t) return; notes.unshift(t); text.value = ''; save('notes-items', notes); render(); });
  render();
}`,
  },
  {
    id: 'calculator',
    description: 'Add, subtract, multiply and divide two numbers',
    keywords: /\b(calculator|calculate|arithmetic)\b/i,
    html: `<section data-feature="calculator"><h2>Calculator</h2>
  <form id="calc-form"><input id="calc-a" type="number" step="any" aria-label="First number" required>
  <select id="calc-op" aria-label="Operation"><option value="+">+</option><option value="-">-</option><option value="*">x</option><option value="/">/</option></select>
  <input id="calc-b" type="number" step="any" aria-label="Second number" required><button type="submit">=</button></form>
  <p class="big" id="calc-result" aria-live="polite"></p></section>`,
    js: `function initCalculator(root) {
  var ops = { '+': function (a, b) { return a + b; }, '-': function (a, b) { return a - b; }, '*': function (a, b) { return a * b; }, '/': function (a, b) { return b === 0 ? NaN : a / b; } };
  root.querySelector('#calc-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var a = Number(root.querySelector('#calc-a').value), b = Number(root.querySelector('#calc-b').value), op = root.querySelector('#calc-op').value;
    var r = ops[op](a, b);
    root.querySelector('#calc-result').textContent = Number.isFinite(r) ? String(r) : 'Cannot compute';
  });
}`,
  },
  {
    id: 'timer',
    description: 'A stopwatch with start, stop and reset',
    keywords: /\b(timer|stopwatch|clock)\b/i,
    html: `<section data-feature="timer"><h2>Stopwatch</h2>
  <p class="big" id="timer-display" aria-live="off">0.0 s</p>
  <button type="button" id="timer-start">Start</button> <button type="button" id="timer-stop">Stop</button> <button type="button" id="timer-reset">Reset</button></section>`,
    js: `function initTimer(root) {
  var out = root.querySelector('#timer-display'), elapsed = 0, startedAt = 0, handle = null;
  function show() { out.textContent = (elapsed / 1000).toFixed(1) + ' s'; }
  function tick() { elapsed += Date.now() - startedAt; startedAt = Date.now(); show(); }
  root.querySelector('#timer-start').addEventListener('click', function () { if (handle) return; startedAt = Date.now(); handle = setInterval(tick, 100); });
  root.querySelector('#timer-stop').addEventListener('click', function () { if (!handle) return; tick(); clearInterval(handle); handle = null; });
  root.querySelector('#timer-reset').addEventListener('click', function () { if (handle) { clearInterval(handle); handle = null; } elapsed = 0; show(); });
  show();
}`,
  },
  {
    id: 'contact-form',
    description: 'A contact form that validates input and confirms locally (nothing is sent)',
    keywords: /\b(contact|feedback|form)\b/i,
    html: `<section data-feature="contact-form"><h2>Contact</h2>
  <form id="contact-form" novalidate><label>Name <input id="contact-name" type="text"></label>
  <label>Email <input id="contact-email" type="email"></label>
  <label>Message <textarea id="contact-message" rows="4"></textarea></label>
  <button type="submit">Send</button></form><p id="contact-status" role="status"></p></section>`,
    js: `function initContact(root) {
  var status = root.querySelector('#contact-status');
  root.querySelector('#contact-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = root.querySelector('#contact-name').value.trim(), email = root.querySelector('#contact-email').value.trim(), msg = root.querySelector('#contact-message').value.trim();
    if (!name || !msg || !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) { status.textContent = 'Please fill in a name, a valid email and a message.'; return; }
    status.textContent = 'Thanks, ' + name + '. Your message was recorded on this page only.';
    e.target.reset();
  });
}`,
  },
];

const FALLBACK: Template = {
  id: 'page',
  description: 'A page that shows the requirements',
  keywords: /$^/,
  html: '<section data-feature="page"><h2>About</h2><p id="page-text"></p></section>',
  js: `function initPage(root) { root.querySelector('#page-text').textContent = window.APP_REQUIREMENTS || ''; }`,
};

const INIT_NAMES: Record<string, string> = {
  'todo-list': 'initTodo',
  counter: 'initCounter',
  notes: 'initNotes',
  calculator: 'initCalculator',
  timer: 'initTimer',
  'contact-form': 'initContact',
  page: 'initPage',
};

export function detectFeatures(requirements: string): Feature[] {
  const found = TEMPLATES.filter((t) => t.keywords.test(requirements));
  return (found.length ? found : [FALLBACK]).map((t) => ({ id: t.id, description: t.description }));
}

export function titleFrom(requirements: string): string {
  const words = requirements.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
  const t = words.join(' ');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'My app';
}

const CSS = `:root { color-scheme: light dark; --bg: #fafaf9; --fg: #1c1917; --accent: #2563eb; --line: #d6d3d1; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1917; --fg: #fafaf9; --line: #44403c; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 640px; margin: 0 auto; }
section { border: 1px solid var(--line); border-radius: 8px; padding: 16px; margin: 16px 0; }
h1 { margin-top: 0; } h2 { margin-top: 0; font-size: 1.1rem; }
button { background: var(--accent); color: #fff; border: 0; border-radius: 6px; padding: 8px 14px; font: inherit; cursor: pointer; }
input, select, textarea { font: inherit; padding: 8px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; }
label { display: block; margin: 8px 0; } label input, label textarea { display: block; width: 100%; }
ul { padding-left: 0; list-style: none; } li { display: flex; gap: 8px; align-items: center; padding: 6px 0; }
.done { text-decoration: line-through; opacity: 0.6; } .big { font-size: 2rem; margin: 8px 0; }
`;

export function buildFiles(plan: Plan): Array<{ path: string; content: string }> {
  const chosen = plan.features.map((f) => TEMPLATES.find((t) => t.id === f.id) ?? (f.id === 'page' ? FALLBACK : null)).filter((t): t is Template => t !== null);
  const sections = chosen.map((t) => '  ' + t.html).join('\n');
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(plan.title)}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
<main>
  <h1>${escapeHtml(plan.title)}</h1>
${sections}
</main>
<script src="app.js"></script>
</body>
</html>
`;
  const js = `(function () {
  'use strict';
  window.APP_REQUIREMENTS = ${JSON.stringify(plan.requirements).replace(/</g, '\\u003c')};
  function load(key, fallback) { try { var v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } }
  function save(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ } }
${chosen.map((t) => t.js).join('\n')}
  var inits = { ${chosen.map((t) => `'${t.id}': ${INIT_NAMES[t.id]}`).join(', ')} };
  Object.keys(inits).forEach(function (id) { var root = document.querySelector('[data-feature="' + id + '"]'); if (root) inits[id](root); });
})();
`;
  const readme = `# ${plan.title}

Built by Anvil from these requirements:

> ${plan.requirements.replace(/\n/g, '\n> ')}

Features: ${plan.features.map((f) => `${f.id} (${f.description})`).join('; ')}.

Open \`index.html\` in a browser. The app is static, makes no network requests and keeps data in local storage.
`;
  return [
    { path: 'index.html', content: html },
    { path: 'styles.css', content: CSS },
    { path: 'app.js', content: js },
    { path: 'README.md', content: readme },
  ];
}
