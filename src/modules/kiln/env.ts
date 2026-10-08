/**
 * Builds the environment for a sandboxed process from scratch.
 *
 * Nothing is inherited from the platform process: the sandbox gets a fixed
 * allow-list plus caller-supplied values, and any key that looks like a
 * credential is refused outright rather than silently dropped, so a caller
 * that tries to pass one finds out (INV-3: no platform secrets in the sandbox).
 */

const SECRET_KEY = /key|secret|token|passw|credential|auth|cookie|session|database_url|direct_url|dsn|private/i;
const SECRET_VALUE = /(AIzaSy[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|sk_(?:test|live)_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|postgres(?:ql)?:\/\/[^\s]+@)/;

export class SandboxEnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxEnvError';
  }
}

export function buildSandboxEnv(
  workspaceDir: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: workspaceDir,
    TMPDIR: workspaceDir,
    LANG: 'C.UTF-8',
    NODE_ENV: 'production',
    NO_COLOR: '1',
    KILN_SANDBOX: '1',
  };
  for (const [key, value] of Object.entries(extra)) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key)) {
      throw new SandboxEnvError(`Invalid sandbox env var name: ${key}`);
    }
    if (SECRET_KEY.test(key) || SECRET_VALUE.test(value)) {
      throw new SandboxEnvError(`Refusing to pass a credential-shaped env var into the sandbox: ${key}`);
    }
    env[key] = value;
  }
  return env;
}
