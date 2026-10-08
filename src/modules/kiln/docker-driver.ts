import { spawn } from 'child_process';
import path from 'path';
import { runIsolated } from './process-runner';
import { buildSandboxEnv } from './env';
import type { ExecutionLimits, SandboxDriver, SandboxProcess, SandboxSpec } from './types';

/**
 * Preferred driver: one throwaway container per sandboxed process.
 *
 * `--network none`, read-only root filesystem, all capabilities dropped,
 * no-new-privileges, non-root user, cgroup memory (swap disabled), CPU and
 * PID limits, rlimits for CPU time / file size / open files, and only the
 * sandbox's own workspace mounted read-write. Nothing from the host
 * environment is passed through (`buildSandboxEnv`).
 */

export const DEFAULT_KILN_IMAGE = 'node:24-alpine';
const CONTAINER_WORKDIR = '/work';

export interface DockerArgsInput {
  containerName: string;
  image: string;
  workspaceDir: string;
  limits: ExecutionLimits;
  env: Record<string, string>;
  readOnlyMounts: Array<{ hostPath: string; containerPath: string }>;
  entry: string;
  args: string[];
}

export function buildDockerArgs(input: DockerArgsInput): string[] {
  const { limits } = input;
  const heapMb = Math.max(16, Math.floor(limits.memoryMb * 0.75));
  const args = [
    'run',
    '--rm',
    '-i',
    '--name',
    input.containerName,
    '--network',
    'none',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=16m',
    '--cap-drop=ALL',
    '--security-opt',
    'no-new-privileges',
    '--user',
    '1000:1000',
    '--memory',
    `${limits.memoryMb}m`,
    '--memory-swap',
    `${limits.memoryMb}m`,
    '--cpus',
    '1',
    '--pids-limit',
    '32',
    '--ulimit',
    `cpu=${limits.cpuSeconds}:${limits.cpuSeconds}`,
    '--ulimit',
    `fsize=${limits.maxFileBytes}:${limits.maxFileBytes}`,
    '--ulimit',
    `nofile=${limits.maxOpenFiles}:${limits.maxOpenFiles}`,
    '-v',
    `${path.resolve(input.workspaceDir)}:${CONTAINER_WORKDIR}:rw`,
    '-w',
    CONTAINER_WORKDIR,
  ];
  for (const mount of input.readOnlyMounts) {
    args.push('-v', `${path.resolve(mount.hostPath)}:${mount.containerPath}:ro`);
  }
  for (const [key, value] of Object.entries(input.env)) {
    args.push('-e', `${key}=${value}`);
  }
  args.push(
    input.image,
    'node',
    `--max-old-space-size=${heapMb}`,
    '--disable-proto=throw',
    `${CONTAINER_WORKDIR}/${input.entry}`,
    ...input.args
  );
  return args;
}

export class DockerDriver implements SandboxDriver {
  readonly name = 'docker';
  constructor(private readonly image = process.env.KILN_DOCKER_IMAGE || DEFAULT_KILN_IMAGE) {}

  async isAvailable(): Promise<boolean> {
    return new Promise((resolve) => {
      const proc = spawn('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore' });
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve(false);
      }, 3000);
      proc.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    });
  }

  async start(spec: SandboxSpec, workspaceDir: string): Promise<SandboxProcess> {
    const containerName = `kiln-${path.basename(path.dirname(workspaceDir))}-${path.basename(workspaceDir)}`
      .replace(/[^a-zA-Z0-9_.-]/g, '_')
      .slice(0, 120);
    const mounts = (spec.readOnlyMounts ?? []).map((m, i) => ({
      envVar: m.envVar,
      hostPath: m.hostPath,
      containerPath: `/ro/${i}`,
    }));
    const env = buildSandboxEnv(CONTAINER_WORKDIR, {
      ...(spec.env ?? {}),
      ...Object.fromEntries(mounts.map((m) => [m.envVar, m.containerPath])),
    });
    const args = buildDockerArgs({
      containerName,
      image: this.image,
      workspaceDir,
      limits: spec.limits,
      env,
      readOnlyMounts: mounts,
      entry: spec.entry,
      args: spec.args ?? [],
    });
    return runIsolated({
      driver: this.name,
      command: 'docker',
      args,
      // The docker CLI itself needs the host env to reach the daemon; the container does not get it.
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: process.env.HOME ?? '/tmp',
        ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
      },
      cwd: workspaceDir,
      workspaceDir,
      limits: spec.limits,
      stdin: spec.stdin,
      sampleRss: false,
      onKill: () => {
        spawn('docker', ['kill', containerName], { stdio: 'ignore' }).on('error', () => {});
      },
    });
  }
}
