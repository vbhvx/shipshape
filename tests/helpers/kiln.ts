import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Kiln, selectDriver, type SandboxDriver } from '@/modules/kiln';
import { DEFAULT_KILN_IMAGE } from '@/modules/kiln/docker-driver';

/**
 * Resolves the real isolating driver for this host, or null.
 *
 * Suites that need a sandbox skip when none is usable and FAIL when
 * REQUIRE_KILN=1, matching the repo's rule for Docker/DB suites: a missing
 * tool never turns CI red, and a broken one never passes silently.
 * The Docker driver counts as usable only when its image is already pulled
 * (`docker pull node:24-alpine`, or KILN_DOCKER_IMAGE), so a daemon that is
 * merely running does not trigger image pulls inside tests.
 */
export async function availableDriver(): Promise<SandboxDriver | null> {
  try {
    const driver = await selectDriver();
    if (driver.name === 'docker') {
      const image = process.env.KILN_DOCKER_IMAGE || DEFAULT_KILN_IMAGE;
      try {
        execFileSync('docker', ['image', 'inspect', image], { stdio: 'ignore', timeout: 10_000 });
      } catch {
        if (process.env.REQUIRE_KILN === '1') throw new Error(`Kiln image ${image} is not present; pull it first`);
        return null;
      }
    }
    return driver;
  } catch (err) {
    if (process.env.REQUIRE_KILN === '1') throw err;
    return null;
  }
}

/** Top-level-await friendly probe for `describe.skipIf`. */
export const kilnDriver: SandboxDriver | null = await availableDriver();

export function tempKiln(): { kiln: Kiln; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-test-'));
  return { kiln: new Kiln({ root, driver: kilnDriver ?? undefined }), root };
}
