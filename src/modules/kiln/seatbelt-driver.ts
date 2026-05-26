import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { runIsolated } from './process-runner';
import { buildSandboxEnv } from './env';
import type { ExecutionLimits, SandboxDriver, SandboxProcess, SandboxSpec } from './types';

/**
 * macOS fallback driver: Seatbelt (`sandbox-exec`) + POSIX rlimits.
 *
 * Used when Docker is not available. What it enforces:
 *   - deny-by-default profile: no network, no process creation after start,
 *     no IPC beyond a minimum, writes only inside the sandbox's own workspace,
 *     reads only of the workspace, the Node runtime and system libraries
 *     (not $HOME, not the platform checkout, not other runs' directories)
 *   - RLIMIT_CPU, RLIMIT_FSIZE, RLIMIT_NOFILE via `ulimit` before exec
 *   - memory via the V8 heap cap plus an RSS watchdog (macOS ignores RLIMIT_AS)
 *   - wall time, output size and workspace size via the process runner
 *
 * What it does NOT give you, compared with a container or microVM:
 *   - it shares the host kernel with no namespace separation; a kernel or
 *     Seatbelt bug is an escape
 *   - file metadata (existence, size, mtime) is readable everywhere, because
 *     Node walks path components with stat; file contents are not
 *   - `sandbox-exec` is deprecated by Apple, though it still ships and works
 * See docs/P4_AGENTS_WITH_LIMITS.md for the verified/unverified list.
 */

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

function sbString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Host paths the Node runtime itself needs to read. */
export function runtimeReadPaths(nodePath = fs.realpathSync(process.execPath)): string[] {
  const extra = (process.env.KILN_SEATBELT_EXTRA_READ || '').split(':').filter(Boolean);
  if (nodePath.startsWith('/opt/homebrew/')) {
    return [
      '/opt/homebrew/Cellar',
      '/opt/homebrew/etc/openssl@3',
      '/opt/homebrew/etc/openssl@4',
      '/opt/homebrew/etc/ca-certificates',
      ...extra,
    ];
  }
  // A self-contained Node install: <prefix>/bin/node
  return [path.dirname(path.dirname(nodePath)), ...extra];
}

export interface SeatbeltProfileInput {
  nodePath: string;
  workspaceDir: string; // realpath
  readOnlyPaths: string[]; // realpaths
  runtimePaths: string[];
}

/** Pure profile builder, unit-tested for what it allows and denies. */
export function buildSeatbeltProfile(input: SeatbeltProfileInput): string {
  const readSubpaths = [
    '/usr/lib',
    '/System',
    '/Library/Apple',
    '/private/var/db/dyld',
    ...input.runtimePaths,
    ...input.readOnlyPaths,
  ];
  return [
    '(version 1)',
    '(deny default)',
    // Only the Node binary may be executed, and only as the first exec.
    `(allow process-exec (literal ${sbString(input.nodePath)}))`,
    `(allow file-read* ${readSubpaths.map((p) => `(subpath ${sbString(p)})`).join(' ')} (literal "/") (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))`,
    '(allow file-read-metadata)',
    `(allow file-read* file-write* (subpath ${sbString(input.workspaceDir)}))`,
    '(allow file-write* (literal "/dev/null"))',
    '(allow sysctl-read)',
    '(allow signal (target self))',
    '(allow process-info* (target self))',
    '(allow ipc-posix-shm-read-data)',
    '(allow mach-lookup (global-name "com.apple.system.notification_center"))',
    // Explicit, even though deny-default already covers them: these are the escape routes.
    '(deny network*)',
    '(deny process-fork)',
  ].join('\n');
}

export function ulimitPrefix(limits: ExecutionLimits): string {
  // macOS /bin/sh counts -f in 1024-byte blocks.
  const fileBlocks = Math.max(1, Math.ceil(limits.maxFileBytes / 1024));
  return `ulimit -t ${limits.cpuSeconds} && ulimit -f ${fileBlocks} && ulimit -n ${limits.maxOpenFiles} && exec "$0" "$@"`;
}

export class SeatbeltDriver implements SandboxDriver {
  readonly name = 'seatbelt';

  async isAvailable(): Promise<boolean> {
    if (process.platform !== 'darwin') return false;
    try {
      await fsp.access(SANDBOX_EXEC, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }

  async start(spec: SandboxSpec, workspaceDir: string): Promise<SandboxProcess> {
    const nodePath = fs.realpathSync(process.execPath);
    const realWorkspace = fs.realpathSync(workspaceDir);
    const mounts = (spec.readOnlyMounts ?? []).map((m) => ({ ...m, hostPath: fs.realpathSync(m.hostPath) }));
    const profile = buildSeatbeltProfile({
      nodePath,
      workspaceDir: realWorkspace,
      readOnlyPaths: mounts.map((m) => m.hostPath),
      runtimePaths: runtimeReadPaths(nodePath),
    });
    // The profile lives beside the workspace, outside anything the sandbox can read.
    const profilePath = `${realWorkspace}.sb`;
    await fsp.writeFile(profilePath, profile, 'utf-8');

    const env = buildSandboxEnv(realWorkspace, {
      ...(spec.env ?? {}),
      ...Object.fromEntries(mounts.map((m) => [m.envVar, m.hostPath])),
    });

    const heapMb = Math.max(16, Math.floor(spec.limits.memoryMb * 0.75));
    return runIsolated({
      driver: this.name,
      command: '/bin/sh',
      args: [
        '-c',
        ulimitPrefix(spec.limits),
        SANDBOX_EXEC,
        '-f',
        profilePath,
        nodePath,
        `--max-old-space-size=${heapMb}`,
        '--disable-proto=throw',
        path.join(realWorkspace, spec.entry),
        ...(spec.args ?? []),
      ],
      env,
      cwd: realWorkspace,
      workspaceDir: realWorkspace,
      limits: spec.limits,
      stdin: spec.stdin,
      sampleRss: true,
    });
  }
}
