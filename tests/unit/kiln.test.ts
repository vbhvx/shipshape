import { describe, it, expect } from 'vitest';
import { resolveLimits, HARD_CEILING, selectDriver, SandboxUnavailableError } from '@/modules/kiln';
import { buildSandboxEnv, SandboxEnvError } from '@/modules/kiln/env';
import { buildSeatbeltProfile, ulimitPrefix } from '@/modules/kiln/seatbelt-driver';
import { buildDockerArgs } from '@/modules/kiln/docker-driver';
import { classifyExit } from '@/modules/kiln/process-runner';
import type { SandboxDriver } from '@/modules/kiln';

const fakeDriver = (name: string, available: boolean): SandboxDriver => ({
  name,
  isAvailable: async () => available,
  start: async () => {
    throw new Error('not used');
  },
});

describe('Kiln limits', () => {
  it('clamps every limit to the platform ceiling and keeps network and subprocesses off', () => {
    const limits = resolveLimits({ wallTimeMs: 10 ** 9, memoryMb: 10 ** 6, cpuSeconds: -5 });
    expect(limits.wallTimeMs).toBe(HARD_CEILING.wallTimeMs);
    expect(limits.memoryMb).toBe(HARD_CEILING.memoryMb);
    expect(limits.cpuSeconds).toBe(1);
    expect(limits.network).toBe('none');
    expect(limits.allowSubprocesses).toBe(false);
  });

  it('applies a caller ceiling below the platform ceiling', () => {
    expect(resolveLimits({ wallTimeMs: 60_000 }, { wallTimeMs: 2_000 }).wallTimeMs).toBe(2_000);
  });
});

describe('Kiln sandbox environment (INV-3)', () => {
  it('starts from an empty allow-list instead of inheriting the platform env', () => {
    process.env.KILN_UNIT_PLATFORM_ONLY = 'should-not-leak';
    const env = buildSandboxEnv('/work');
    expect(env.KILN_UNIT_PLATFORM_ONLY).toBeUndefined();
    expect(Object.keys(env).sort()).toEqual(['HOME', 'KILN_SANDBOX', 'LANG', 'NODE_ENV', 'NO_COLOR', 'PATH', 'TMPDIR']);
    delete process.env.KILN_UNIT_PLATFORM_ONLY;
  });

  it.each([
    ['GEMINI_API_KEY', 'x'],
    ['DATABASE_URL', 'x'],
    ['CLERK_SECRET_KEY', 'x'],
    ['GITHUB_TOKEN', 'x'],
    ['HARMLESS', 'postgresql://u:p@db.example/x'],
    ['HARMLESS', 'sk-abcdefghijklmnopqrstuvwxyz'],
  ])('refuses credential-shaped %s', (key, value) => {
    expect(() => buildSandboxEnv('/work', { [key]: value })).toThrow(SandboxEnvError);
  });
});

describe('Seatbelt profile', () => {
  const profile = buildSeatbeltProfile({
    nodePath: '/opt/node/bin/node',
    workspaceDir: '/private/tmp/kiln/run_a/exec-1',
    readOnlyPaths: ['/srv/typescript'],
    runtimePaths: ['/opt/node'],
  });

  it('denies by default and explicitly denies network and process creation', () => {
    expect(profile).toContain('(deny default)');
    expect(profile).toContain('(deny network*)');
    expect(profile).toContain('(deny process-fork)');
    expect(profile).not.toMatch(/allow network/);
  });

  it('allows writes only under the sandbox workspace', () => {
    const writeRules = profile.split('\n').filter((l) => l.includes('file-write*'));
    expect(writeRules).toEqual([
      '(allow file-read* file-write* (subpath "/private/tmp/kiln/run_a/exec-1"))',
      '(allow file-write* (literal "/dev/null"))',
    ]);
  });

  it('allows exec of the node binary only', () => {
    const execRules = profile.split('\n').filter((l) => l.includes('process-exec'));
    expect(execRules).toEqual(['(allow process-exec (literal "/opt/node/bin/node"))']);
  });

  it('escapes quotes in paths', () => {
    const p = buildSeatbeltProfile({ nodePath: '/n', workspaceDir: '/a"b', readOnlyPaths: [], runtimePaths: [] });
    expect(p).toContain('(subpath "/a\\"b")');
  });

  it('sets CPU, file-size and fd rlimits before exec', () => {
    const prefix = ulimitPrefix(resolveLimits({ cpuSeconds: 3, maxFileBytes: 4096, maxOpenFiles: 32 }));
    expect(prefix).toBe('ulimit -t 3 && ulimit -f 4 && ulimit -n 32 && exec "$0" "$@"');
  });
});

describe('Docker args', () => {
  const args = buildDockerArgs({
    containerName: 'kiln-x',
    image: 'node:24-alpine',
    workspaceDir: '/tmp/kiln/run/exec-1',
    limits: resolveLimits({ memoryMb: 128, cpuSeconds: 2, maxFileBytes: 1000, maxOpenFiles: 16 }),
    env: { PATH: '/usr/bin:/bin' },
    readOnlyMounts: [{ hostPath: '/srv/ts', containerPath: '/ro/0' }],
    entry: 'main.mjs',
    args: [],
  });
  const joined = args.join(' ');

  it('isolates network, filesystem, privileges and resources', () => {
    expect(joined).toContain('--network none');
    expect(joined).toContain('--read-only');
    expect(joined).toContain('--cap-drop=ALL');
    expect(joined).toContain('--security-opt no-new-privileges');
    expect(joined).toContain('--user 1000:1000');
    expect(joined).toContain('--memory 128m --memory-swap 128m');
    expect(joined).toContain('--pids-limit 32');
    expect(joined).toContain('--ulimit cpu=2:2');
    expect(joined).toContain('--ulimit fsize=1000:1000');
    expect(joined).toContain('--ulimit nofile=16:16');
    expect(joined).toContain('/srv/ts:/ro/0:ro');
    expect(joined).toContain('/tmp/kiln/run/exec-1:/work:rw');
  });

  it('mounts nothing else from the host and publishes no ports', () => {
    expect(args.filter((a) => a === '-v')).toHaveLength(2);
    expect(joined).not.toMatch(/\s-p\s|--publish|--privileged|docker\.sock/);
  });
});

describe('Kiln exit classification', () => {
  it('maps rlimit signals and heap exhaustion', () => {
    expect(classifyExit(null, 'SIGXCPU', '')).toBe('cpu_limit');
    expect(classifyExit(1, null, 'Error: EFBIG: file too large, write')).toBe('file_limit');
    expect(classifyExit(134, null, 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBe('memory_limit');
    expect(classifyExit(0, null, '')).toBe('ok');
    expect(classifyExit(2, null, 'boom')).toBe('error');
  });
});

describe('Kiln driver selection fails closed (INV-2)', () => {
  it('throws instead of running on the host when no driver is available', async () => {
    await expect(
      selectDriver('auto', { docker: fakeDriver('docker', false), seatbelt: fakeDriver('seatbelt', false) })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('prefers docker, then seatbelt', async () => {
    const both = { docker: fakeDriver('docker', true), seatbelt: fakeDriver('seatbelt', true) };
    expect((await selectDriver('auto', both)).name).toBe('docker');
    const onlySeatbelt = { docker: fakeDriver('docker', false), seatbelt: fakeDriver('seatbelt', true) };
    expect((await selectDriver('auto', onlySeatbelt)).name).toBe('seatbelt');
  });

  it('does not substitute a driver when one is named explicitly', async () => {
    await expect(
      selectDriver('docker', { docker: fakeDriver('docker', false), seatbelt: fakeDriver('seatbelt', true) })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });
});
