import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { validateSafePath } from '@/server/security/safe-paths';
import { DockerDriver } from './docker-driver';
import { SeatbeltDriver } from './seatbelt-driver';
import {
  SandboxUnavailableError,
  type ExecResult,
  type SandboxDriver,
  type SandboxProcess,
  type SandboxSpec,
} from './types';

export * from './types';
export { resolveLimits, DEFAULT_LIMITS, HARD_CEILING } from './limits';

/**
 * Kiln facade: per-run workspaces + the selected isolating driver.
 *
 * Driver choice (`KILN_DRIVER`): `docker`, `seatbelt`, or `auto` (default:
 * Docker if its daemon answers, else Seatbelt on macOS). If the chosen driver
 * is unavailable Kiln throws `SandboxUnavailableError`; it never falls back to
 * running code directly on the host.
 */

export type DriverPreference = 'auto' | 'docker' | 'seatbelt';

export async function selectDriver(
  preference: DriverPreference = (process.env.KILN_DRIVER as DriverPreference) || 'auto',
  candidates: { docker: SandboxDriver; seatbelt: SandboxDriver } = {
    docker: new DockerDriver(),
    seatbelt: new SeatbeltDriver(),
  }
): Promise<SandboxDriver> {
  if (preference === 'docker' || preference === 'seatbelt') {
    const driver = candidates[preference];
    if (await driver.isAvailable()) return driver;
    throw new SandboxUnavailableError(`Kiln driver '${preference}' is not available on this host`);
  }
  if (await candidates.docker.isAvailable()) return candidates.docker;
  if (await candidates.seatbelt.isAvailable()) return candidates.seatbelt;
  throw new SandboxUnavailableError(
    'No isolating sandbox is available (Docker daemon unreachable and Seatbelt unsupported). Refusing to run untrusted code.'
  );
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  if (!cleaned) throw new Error('Empty sandbox path segment');
  return cleaned;
}

export class Kiln {
  private counter = 0;
  private driverPromise: Promise<SandboxDriver> | null = null;

  constructor(
    private readonly options: {
      root?: string;
      driver?: SandboxDriver;
      preference?: DriverPreference;
      keepWorkspaces?: boolean;
    } = {}
  ) {}

  get root(): string {
    return this.options.root || process.env.KILN_ROOT || path.join(os.tmpdir(), 'shipshape-kiln');
  }

  driver(): Promise<SandboxDriver> {
    if (this.options.driver) return Promise.resolve(this.options.driver);
    this.driverPromise ??= selectDriver(this.options.preference);
    // Don't cache a failure: Docker may come up later.
    this.driverPromise.catch(() => {
      this.driverPromise = null;
    });
    return this.driverPromise;
  }

  /** Creates `<root>/<runId>/<label>-<n>/` and writes the spec's files into it. */
  async prepareWorkspace(spec: SandboxSpec): Promise<string> {
    const runDir = path.join(this.root, safeSegment(spec.runId));
    const dir = path.join(runDir, `${safeSegment(spec.label)}-${process.pid}-${++this.counter}`);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    for (const [rel, content] of Object.entries(spec.files)) {
      const check = validateSafePath(rel);
      if (!check.isValid) throw new Error(`Unsafe sandbox file path '${rel}': ${check.error}`);
      const full = path.resolve(dir, check.normalizedPath);
      if (!full.startsWith(dir + path.sep)) throw new Error(`Sandbox file escapes workspace: ${rel}`);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, content, 'utf-8');
    }
    return dir;
  }

  /** Starts an interactive sandboxed process (used for agent programs). */
  async start(spec: SandboxSpec): Promise<SandboxProcess> {
    const driver = await this.driver();
    const dir = await this.prepareWorkspace(spec);
    if (driver.name === 'docker') {
      // The container runs as uid 1000, which may not own the host directory.
      await fs.chmod(dir, 0o777);
    }
    let proc: SandboxProcess;
    try {
      proc = await driver.start(spec, dir);
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      await fs.rmdir(path.dirname(dir)).catch(() => {});
      throw err;
    }
    if (this.options.keepWorkspaces) return proc;
    // The workspace is gone before `done` resolves, so nothing a run wrote outlives it.
    const done = proc.done.then(async (result) => {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(`${dir}.sb`, { force: true }).catch(() => {});
      // Drop the run directory once its last sandbox is gone (rmdir fails while others still run).
      await fs.rmdir(path.dirname(dir)).catch(() => {});
      return result;
    });
    return { ...proc, done };
  }

  /** Runs a sandboxed process to completion. `signal` kills it early. */
  async exec(spec: SandboxSpec, signal?: AbortSignal): Promise<ExecResult> {
    if (signal?.aborted) throw new Error('Sandbox execution aborted before start');
    const proc = await this.start(spec);
    const onAbort = () => proc.kill(String(signal?.reason ?? 'aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    proc.endInput();
    try {
      return await proc.done;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Removes a run's whole directory (retention / run cleanup). */
  async removeRun(runId: string): Promise<void> {
    await fs.rm(path.join(this.root, safeSegment(runId)), { recursive: true, force: true });
  }
}
