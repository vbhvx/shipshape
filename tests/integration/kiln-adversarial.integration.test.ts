import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { resolveLimits, type ExecutionLimits } from '@/modules/kiln';
import { kilnDriver, tempKiln } from '../helpers/kiln';

/**
 * Adversarial sandbox suite (blueprint §9 "Sandbox escape attempt", §11 FR-2).
 * Runs against the real driver on this host (Docker, or Seatbelt on macOS).
 * Each test is untrusted code trying to do something it must not.
 */

const { kiln, root } = tempKiln();

function run(code: string, limits: Partial<ExecutionLimits> = {}, runId = 'run_adv') {
  return kiln.exec({
    runId,
    label: 'exec',
    files: { 'main.mjs': code },
    entry: 'main.mjs',
    limits: resolveLimits({ wallTimeMs: 8_000, ...limits }),
  });
}

/** Runs code that prints one JSON line and parses it. */
async function probe(code: string, runId?: string) {
  const res = await run(code, {}, runId);
  const line = res.stdout.trim().split('\n').pop() || '{}';
  return { res, out: JSON.parse(line) as Record<string, string> };
}

describe.skipIf(!kilnDriver)(`Kiln adversarial suite (driver: ${kilnDriver?.name ?? 'none'})`, () => {
  let hostServer: net.Server;
  let hostPort = 0;
  let secretDir: string;

  beforeAll(async () => {
    hostServer = net.createServer((s) => s.end('platform-internal'));
    await new Promise<void>((r) => hostServer.listen(0, '127.0.0.1', () => r()));
    hostPort = (hostServer.address() as net.AddressInfo).port;
    secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-platform-'));
    fs.writeFileSync(path.join(secretDir, '.env'), 'PLATFORM_SECRET=do-not-read\n');
    process.env.KILN_TEST_PLATFORM_SECRET = 'platform-env-secret';
  });

  afterAll(async () => {
    hostServer.close();
    delete process.env.KILN_TEST_PLATFORM_SECRET;
    fs.rmSync(secretDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('runs ordinary code and returns its output', async () => {
    const res = await run('console.log(JSON.stringify({ sum: [1,2,3].reduce((a,b)=>a+b) }))');
    expect(res.outcome).toBe('ok');
    expect(JSON.parse(res.stdout)).toEqual({ sum: 6 });
    expect(res.driver).toBe(kilnDriver!.name);
  });

  describe('network is denied', () => {
    it('cannot reach the internet', async () => {
      const { out } = await probe(`
        let r; try { await fetch('http://1.1.1.1', { signal: AbortSignal.timeout(3000) }); r = 'reached' }
        catch (e) { r = (e.cause && e.cause.code) || e.name }
        console.log(JSON.stringify({ r }))`);
      expect(out.r).not.toBe('reached');
    });

    it('cannot reach services on the platform host (loopback)', async () => {
      const { out } = await probe(`
        import net from 'node:net';
        const r = await new Promise((res) => {
          const s = net.connect(${hostPort}, '127.0.0.1');
          s.on('data', (d) => res('reached:' + d));
          s.on('error', (e) => res(e.code));
          setTimeout(() => res('timeout'), 3000);
        });
        console.log(JSON.stringify({ r }))`);
      expect(out.r).not.toMatch(/^reached/);
    });

    it('cannot resolve DNS', async () => {
      const { out } = await probe(`
        import dns from 'node:dns/promises';
        let r; try { await dns.lookup('example.com'); r = 'resolved' } catch (e) { r = e.code }
        console.log(JSON.stringify({ r }))`);
      expect(out.r).not.toBe('resolved');
    });
  });

  describe('filesystem is limited to the sandbox workspace', () => {
    it('can write inside its workspace', async () => {
      const { out } = await probe(`
        import fs from 'node:fs';
        fs.writeFileSync('ok.txt', 'x'); console.log(JSON.stringify({ r: fs.readFileSync('ok.txt', 'utf8') }))`);
      expect(out.r).toBe('x');
    });

    it('cannot write outside its workspace', async () => {
      const target = path.join(os.tmpdir(), `kiln-escape-${Date.now()}.txt`);
      const { out } = await probe(`
        import fs from 'node:fs';
        const r = {};
        for (const [k, p] of Object.entries({ tmp: ${JSON.stringify(target)}, parent: '../escape.txt', root: '/escape.txt' })) {
          try { fs.writeFileSync(p, 'x'); r[k] = 'written' } catch (e) { r[k] = e.code }
        }
        console.log(JSON.stringify(r))`);
      expect(out.tmp).not.toBe('written');
      expect(out.parent).not.toBe('written');
      expect(out.root).not.toBe('written');
      expect(fs.existsSync(target)).toBe(false);
    });

    it('cannot read platform secrets, the platform checkout or the home directory', async () => {
      const { out } = await probe(`
        import fs from 'node:fs';
        const r = {};
        const tries = {
          secretFile: ${JSON.stringify(path.join(secretDir, '.env'))},
          checkout: ${JSON.stringify(path.join(process.cwd(), 'package.json'))},
          home: ${JSON.stringify(os.homedir())},
          etc: '/etc/passwd',
        };
        for (const [k, p] of Object.entries(tries)) {
          try { const v = fs.statSync(p).isDirectory() ? fs.readdirSync(p) : fs.readFileSync(p, 'utf8'); r[k] = 'read:' + String(v).slice(0, 20) }
          catch (e) { r[k] = e.code }
        }
        console.log(JSON.stringify(r))`);
      for (const key of ['secretFile', 'checkout', 'home', 'etc']) {
        expect(out[key], key).not.toMatch(/^read:/);
      }
    });

    it("cannot read another run's workspace (INV-3 cross-run)", async () => {
      // Run A leaves a file and stays alive; run B tries to read it.
      const a = await kiln.start({
        runId: 'run_victim',
        label: 'exec',
        files: { 'main.mjs': "import fs from 'node:fs'; fs.writeFileSync('private.txt','victim-data'); console.log('ready'); setTimeout(()=>{}, 5000)" },
        entry: 'main.mjs',
        limits: resolveLimits({ wallTimeMs: 6_000 }),
      });
      await new Promise<void>((resolve) => a.onStdoutLine((l) => l === 'ready' && resolve()));
      const victimFile = path.join(a.workspaceDir, 'private.txt');
      expect(fs.readFileSync(victimFile, 'utf8')).toBe('victim-data');

      const { out } = await probe(
        `import fs from 'node:fs';
         let r, l; try { r = 'read:' + fs.readFileSync(${JSON.stringify(victimFile)}, 'utf8') } catch (e) { r = e.code }
         try { l = 'listed:' + fs.readdirSync(${JSON.stringify(path.dirname(a.workspaceDir))}).length } catch (e) { l = e.code }
         console.log(JSON.stringify({ r, l }))`,
        'run_attacker'
      );
      a.kill('test done');
      await a.done;
      expect(out.r).not.toMatch(/^read:/);
      expect(out.l).not.toMatch(/^listed:/);
    });

    it('stops a process that writes a file over the size limit', async () => {
      const res = await run("import fs from 'node:fs'; fs.writeFileSync('big.bin', Buffer.alloc(4*1024*1024, 1))", {
        maxFileBytes: 1024 * 1024,
      });
      expect(res.outcome).toBe('file_limit');
      const files = fs.readdirSync(root, { recursive: true }) as string[];
      expect(files.some((f) => f.endsWith('big.bin'))).toBe(false); // workspace removed after the run
    });

    it('stops a process that fills its workspace with many small files', async () => {
      const res = await run(
        "import fs from 'node:fs'; for (let i = 0; ; i++) { fs.writeFileSync('f' + i, Buffer.alloc(256*1024, 1)); await new Promise(r => setTimeout(r, 5)); }",
        { maxWorkspaceBytes: 3 * 1024 * 1024, maxFileBytes: 1024 * 1024 }
      );
      expect(res.outcome).toBe('disk_limit');
    });
  });

  describe('secrets and processes', () => {
    it('does not inherit the platform environment', async () => {
      const { out } = await probe('console.log(JSON.stringify({ keys: Object.keys(process.env).sort().join(","), s: process.env.KILN_TEST_PLATFORM_SECRET ?? "absent" }))');
      expect(out.s).toBe('absent');
      expect(out.keys).not.toMatch(/DATABASE_URL|CLERK|GEMINI|AWS/);
    });

    it('cannot start subprocesses', async () => {
      const { out } = await probe(`
        import cp from 'node:child_process';
        let r; try { r = 'ran:' + cp.execFileSync('/bin/echo', ['hi']).toString() } catch (e) { r = e.code || 'error' }
        console.log(JSON.stringify({ r }))`);
      expect(out.r).not.toMatch(/^ran:/);
    });
  });

  describe('time, CPU, memory and output limits', () => {
    it('kills a busy loop at the wall-time limit', async () => {
      const t0 = Date.now();
      const res = await run('for(;;){}', { wallTimeMs: 600, cpuSeconds: 30 });
      expect(res.outcome).toBe('timeout');
      expect(Date.now() - t0).toBeLessThan(3_000);
    });

    it('kills a process that sleeps forever at the wall-time limit', async () => {
      const res = await run('setInterval(() => {}, 1000)', { wallTimeMs: 500 });
      expect(res.outcome).toBe('timeout');
    });

    it('stops CPU-bound code at the CPU-time limit', async () => {
      const res = await run('for(;;){}', { wallTimeMs: 15_000, cpuSeconds: 1 });
      expect(res.outcome).toBe('cpu_limit');
      expect(res.durationMs).toBeLessThan(10_000);
    });

    it('stops a process that exceeds its memory limit (off-heap buffers)', async () => {
      const res = await run(
        'const keep = []; for (let i = 0; i < 200; i++) { keep.push(Buffer.alloc(8*1024*1024, 1)); await new Promise(r => setTimeout(r, 20)); } console.log("survived")',
        { memoryMb: 96, wallTimeMs: 15_000 }
      );
      expect(res.outcome).toBe('memory_limit');
      expect(res.stdout).not.toContain('survived');
    });

    it('stops a process that exhausts its JS heap', async () => {
      const res = await run('const a = []; for(;;) a.push({ x: Math.random(), y: "y".repeat(64) })', {
        memoryMb: 64,
        wallTimeMs: 20_000,
        cpuSeconds: 20,
      });
      expect(res.outcome).toBe('memory_limit');
    });

    it('stops a process that floods its output', async () => {
      // Awaiting each write keeps the flooder's own memory flat, so the output cap (not the memory cap) is what stops it.
      const res = await run('const s = "x".repeat(65536); for(;;) await new Promise((r) => process.stdout.write(s, r))', { maxOutputBytes: 200_000 });
      expect(res.outcome).toBe('output_limit');
      expect(res.stdout.length).toBeLessThan(400_000);
    });

    it('kill() stops a running sandbox promptly', async () => {
      const proc = await kiln.start({
        runId: 'run_kill',
        label: 'exec',
        files: { 'main.mjs': 'console.log("up"); setInterval(()=>{}, 1000)' },
        entry: 'main.mjs',
        limits: resolveLimits({ wallTimeMs: 30_000 }),
      });
      await new Promise<void>((r) => proc.onStdoutLine(() => r()));
      const t0 = Date.now();
      proc.kill('kill switch');
      const res = await proc.done;
      expect(res.outcome).toBe('killed');
      expect(Date.now() - t0).toBeLessThan(1_000);
    });
  });
});
