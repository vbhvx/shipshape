import { spawn, execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import type { ExecOutcome, ExecResult, ExecutionLimits, SandboxProcess } from './types';

/**
 * Spawns an already-isolated command (sandbox-exec or docker run) and enforces
 * the limits that the kernel or container runtime does not:
 *
 * - wall time: SIGKILL to the whole process group at expiry
 * - output: stdout + stderr are counted; the process is killed past the cap
 * - memory: RSS sampled every `sampleMs` (when `sampleRss` is set)
 * - workspace size: the directory is measured on the same tick
 *
 * Every kill goes to the process group (negative pid), so nothing the process
 * started can outlive it.
 */

export interface RunnerOptions {
  driver: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  workspaceDir: string;
  limits: ExecutionLimits;
  stdin?: string;
  /** Sample host RSS of the pid (seatbelt). Docker enforces memory in the cgroup. */
  sampleRss: boolean;
  sampleMs?: number;
  /** Extra cleanup when killing (e.g. `docker kill`). */
  onKill?: () => void;
}

export async function directorySize(dir: string, budget = Infinity): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: import('fs').Dirent[];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else {
        try {
          total += (await fs.lstat(full)).size;
        } catch {
          // removed while measuring
        }
      }
      if (total > budget) return total;
    }
  }
  return total;
}

function sampleRssMb(pid: number): Promise<number> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-o', 'rss=', '-p', String(pid)], { timeout: 1000 }, (err, stdout) => {
      if (err) return resolve(0);
      const kb = parseInt(String(stdout).trim(), 10);
      resolve(Number.isFinite(kb) ? kb / 1024 : 0);
    });
  });
}

export function runIsolated(options: RunnerOptions): SandboxProcess {
  const { limits } = options;
  const spawnRequested = performance.now();
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env as unknown as NodeJS.ProcessEnv,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const startupMs = Math.round(performance.now() - spawnRequested);
  const startedAt = performance.now();

  let stdout = '';
  let stderr = '';
  let outputBytes = 0;
  let pendingLine = '';
  let peakRssMb = 0;
  let killReason: string | undefined;
  let forcedOutcome: ExecOutcome | undefined;
  let exited = false;
  const lineListeners: Array<(line: string) => void> = [];

  const killGroup = () => {
    if (exited) return;
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
    options.onKill?.();
  };

  const stop = (outcome: ExecOutcome, reason: string) => {
    if (forcedOutcome || exited) return;
    forcedOutcome = outcome;
    killReason = reason;
    killGroup();
  };

  const countOutput = (chunk: Buffer) => {
    outputBytes += chunk.length;
    if (outputBytes > limits.maxOutputBytes) {
      stop('output_limit', `output exceeded ${limits.maxOutputBytes} bytes`);
      return false;
    }
    return true;
  };

  child.stdout.on('data', (chunk: Buffer) => {
    if (!countOutput(chunk)) return;
    const text = chunk.toString('utf-8');
    stdout += text;
    pendingLine += text;
    let idx: number;
    while ((idx = pendingLine.indexOf('\n')) >= 0) {
      const line = pendingLine.slice(0, idx);
      pendingLine = pendingLine.slice(idx + 1);
      for (const cb of lineListeners) cb(line);
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    if (!countOutput(chunk)) return;
    stderr += chunk.toString('utf-8');
  });
  child.stdin.on('error', () => {
    // EPIPE when the process exits before reading its input
  });
  if (options.stdin) child.stdin.write(options.stdin);

  const wallTimer = setTimeout(() => stop('timeout', `wall time ${limits.wallTimeMs}ms exceeded`), limits.wallTimeMs);

  let sampling = false;
  const sampler = setInterval(async () => {
    if (sampling || exited || !child.pid) return;
    sampling = true;
    try {
      if (options.sampleRss) {
        const rss = await sampleRssMb(child.pid);
        peakRssMb = Math.max(peakRssMb, rss);
        if (rss > limits.memoryMb) {
          stop('memory_limit', `resident memory ${Math.round(rss)}MB exceeded ${limits.memoryMb}MB`);
        }
      }
      const size = await directorySize(options.workspaceDir, limits.maxWorkspaceBytes);
      if (size > limits.maxWorkspaceBytes) {
        stop('disk_limit', `workspace exceeded ${limits.maxWorkspaceBytes} bytes`);
      }
    } finally {
      sampling = false;
    }
  }, options.sampleMs ?? 100);

  const done = new Promise<ExecResult>((resolve) => {
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (exited) return;
      exited = true;
      clearTimeout(wallTimer);
      clearInterval(sampler);
      // Reap anything left in the group (should be nothing: forks are denied).
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // group already empty
      }
      if (pendingLine) {
        for (const cb of lineListeners) cb(pendingLine);
        pendingLine = '';
      }
      resolve({
        driver: options.driver,
        outcome: forcedOutcome ?? classifyExit(code, signal, stderr),
        exitCode: code,
        signal,
        stdout,
        stderr,
        durationMs: Math.round(performance.now() - startedAt),
        startupMs,
        peakRssMb: Math.round(peakRssMb),
        killReason,
      });
    };
    child.on('close', finish);
    child.on('error', (err) => {
      stderr += `\n[kiln] spawn failed: ${err.message}`;
      finish(null, null);
    });
  });

  return {
    driver: options.driver,
    workspaceDir: options.workspaceDir,
    writeLine(line: string) {
      if (!exited && child.stdin.writable) child.stdin.write(line + '\n');
    },
    endInput() {
      if (child.stdin.writable) child.stdin.end();
    },
    onStdoutLine(cb) {
      lineListeners.push(cb);
    },
    kill(reason: string) {
      stop('killed', reason);
    },
    done,
  };
}

/** Maps how a process ended to a Kiln outcome when Kiln itself did not stop it. */
export function classifyExit(code: number | null, signal: NodeJS.Signals | null, stderr: string): ExecOutcome {
  if (signal === 'SIGXCPU' || code === 152) return 'cpu_limit';
  if (signal === 'SIGXFSZ' || code === 153 || /EFBIG|File too large/i.test(stderr)) return 'file_limit';
  if (/heap out of memory|Allocation failed|ERR_MEMORY|Cannot allocate memory/i.test(stderr) || code === 137) {
    return 'memory_limit';
  }
  if (code === 0) return 'ok';
  return 'error';
}
