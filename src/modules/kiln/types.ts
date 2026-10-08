/**
 * Kiln: the code-execution sandbox for agent runs (P4 module 19).
 *
 * Every piece of untrusted code (generated apps, agent programs, code an agent
 * asks to run) executes through a `SandboxDriver`. There is deliberately no
 * "run it on the host" driver: if no isolating driver is available, Kiln
 * refuses to execute (fail closed, INV-2).
 */

export interface ExecutionLimits {
  /** Wall-clock limit for the whole process; the process group is SIGKILLed at expiry. */
  wallTimeMs: number;
  /** CPU-time limit (RLIMIT_CPU). The kernel sends SIGXCPU then SIGKILL. */
  cpuSeconds: number;
  /** Resident memory ceiling. Enforced by a watchdog plus the V8 heap cap. */
  memoryMb: number;
  /** Combined stdout + stderr bytes before the process is killed. */
  maxOutputBytes: number;
  /** Largest single file the process may write (RLIMIT_FSIZE). */
  maxFileBytes: number;
  /** Total bytes the process may leave in its workspace. */
  maxWorkspaceBytes: number;
  /** Open file descriptors (RLIMIT_NOFILE). */
  maxOpenFiles: number;
  /** Network access. Only 'none' exists: no sandboxed code gets network. */
  network: 'none';
  /** Whether the process may start subprocesses. Off for all untrusted code. */
  allowSubprocesses: false;
}

export type ExecOutcome =
  | 'ok' // exited 0
  | 'error' // exited non-zero on its own
  | 'timeout'
  | 'cpu_limit'
  | 'memory_limit'
  | 'output_limit'
  | 'file_limit'
  | 'disk_limit'
  | 'killed'; // stopped by the caller (kill switch, budget, run end)

export interface ExecResult {
  driver: string;
  outcome: ExecOutcome;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** Time from spawn request to the process existing (sandbox start time metric). */
  startupMs: number;
  peakRssMb: number;
  killReason?: string;
}

export interface SandboxSpec {
  /** Isolation key: one directory per run; sandboxes never see another run's directory. */
  runId: string;
  /** Short label for this sandbox inside the run (agent, exec, proofline). */
  label: string;
  /** Files written into the sandbox workspace before start (relative, path-checked). */
  files: Record<string, string>;
  /** Node entry script, relative to the workspace. */
  entry: string;
  args?: string[];
  limits: ExecutionLimits;
  /** Host directories the process may read (never write), exposed through env vars. */
  readOnlyMounts?: Array<{ envVar: string; hostPath: string }>;
  /** Extra non-secret env vars. Secret-shaped names are refused. */
  env?: Record<string, string>;
  /** Text written to stdin before it is left open for interactive use. */
  stdin?: string;
}

export interface SandboxProcess {
  readonly driver: string;
  readonly workspaceDir: string;
  /** Writes one line to the process's stdin (interactive protocol use). */
  writeLine(line: string): void;
  endInput(): void;
  /** Called for every complete stdout line, in order. */
  onStdoutLine(cb: (line: string) => void): void;
  kill(reason: string): void;
  readonly done: Promise<ExecResult>;
}

export interface SandboxDriver {
  readonly name: string;
  isAvailable(): Promise<boolean>;
  start(spec: SandboxSpec, workspaceDir: string): Promise<SandboxProcess>;
}

export class SandboxUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxUnavailableError';
  }
}
