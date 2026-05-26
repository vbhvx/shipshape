/**
 * Programs Proofline runs inside Kiln. They are platform code, but they
 * operate on untrusted generated files (and, for tests, execute them), so
 * they run sandboxed like everything else that touches generated code.
 */

/** Parses every source file: JSON.parse for .json, TypeScript's parser for JS/TS. */
export const SYNTAX_CHECKER = String.raw`
import fs from 'node:fs';
import { createRequire } from 'node:module';

const manifest = JSON.parse(fs.readFileSync('__proofline/manifest.json', 'utf8'));
const diagnostics = [];
let ts = null;
try {
  ts = createRequire(import.meta.url)(process.env.PROOFLINE_TS_DIR + '/lib/typescript.js');
} catch (e) {
  console.log(JSON.stringify({ fatal: 'typescript compiler unavailable in sandbox: ' + e.message }));
  process.exit(0);
}
const SCRIPT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
for (const file of manifest) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    try { JSON.parse(text); } catch (e) { diagnostics.push({ check: 'syntax', file, line: null, message: 'JSON: ' + e.message }); }
  } else if (SCRIPT.test(file)) {
    const out = ts.transpileModule(text, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    });
    for (const d of out.diagnostics || []) {
      const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
      diagnostics.push({ check: 'syntax', file, line: pos ? pos.line + 1 : null, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
    }
  }
}
console.log(JSON.stringify({ checked: manifest.length, diagnostics }));
`;

/** Runs generated node:test files in-process (no subprocesses are allowed in Kiln). */
export const TEST_RUNNER = String.raw`
import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';

const files = JSON.parse(fs.readFileSync('__proofline/tests.json', 'utf8')).map((f) => path.resolve(f));
let passed = 0, failed = 0;
const failures = [];
const stream = run({ files, isolation: 'none', concurrency: 1, timeout: 5000 });
stream.on('test:pass', (e) => { if (e.details && e.details.type !== 'suite') passed++; });
stream.on('test:fail', (e) => {
  if (e.details && e.details.type === 'suite') return;
  failed++;
  const err = e.details && e.details.error;
  failures.push({ check: 'tests', file: e.file ? path.relative(process.cwd(), e.file) : null, line: e.line || null, message: e.name + ': ' + String((err && (err.cause && err.cause.message || err.message)) || 'failed').slice(0, 300) });
});
stream.on('data', () => {});
await new Promise((resolve) => stream.on('end', resolve));
console.log(JSON.stringify({ passed, failed, failures }));
process.exit(0);
`;
