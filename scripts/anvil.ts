/**
 * Usage: npm run anvil -- "a todo list with a counter" ./out-dir
 * Offline with a deterministic stub model; uses Claude only when ANTHROPIC_API_KEY is set.
 */
import { buildApp } from '../src/modules/anvil';

async function main() {
  const [requirements, outDir] = process.argv.slice(2);
  if (!requirements || !outDir) {
    console.error('Usage: npm run anvil -- "<requirements>" <output-dir>');
    process.exit(2);
  }
  const result = await buildApp({ requirements, outDir });
  console.log(`model: ${result.modelId}`);
  console.log(`result: ${result.ok ? 'approved' : 'NOT approved'} (${result.reason}) after ${result.turns} turns, ${result.usage.modelCalls} model calls`);
  if (result.findings.length) console.log('findings:\n - ' + result.findings.join('\n - '));
  if (result.outDir) console.log(`written to ${result.outDir}: ${Object.keys(result.files).join(', ')}`);
  process.exit(result.ok ? 0 : 1);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
