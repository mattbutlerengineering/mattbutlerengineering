/**
 * Resolve a workspace CLI to the executable `pnpm exec <tool>` would run.
 *
 * `pnpm exec <tool>` boots the pnpm CLI — a second Node process of its own —
 * only to walk up from the working directory to the nearest
 * `node_modules/.bin` and re-exec the tool from there. Measured on this
 * checkout (2026-12-15): `pnpm exec eslint …` took 1404ms against 796ms for
 * the same eslint invoked directly, and `pnpm exec playwright test --list …`
 * 1850ms against 1270ms, with byte-identical output in both cases. That is
 * ~0.6s of pure wrapper per spawn, and the `@mbe/scripts` suite paid it 17
 * times inside the only cache-missing task of CI's `Test (Node 22, rest)`.
 *
 * This does the same upward walk in-process, so callers keep pnpm's
 * resolution semantics — a package's own `node_modules/.bin` shadows the
 * root's, exactly as `pnpm exec` resolves it — without paying for its boot.
 *
 * Returns the `node_modules/.bin` entry rather than the package's JS
 * entrypoint on purpose: the `.bin` shim is what pnpm itself execs, so a
 * package that changes its entrypoint cannot silently change what runs here.
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The `node_modules/.bin` entry for `tool`, searched from `from` upwards.
 *
 * Throws rather than falling back to `pnpm exec`: a silent fallback would
 * reintroduce the wrapper cost invisibly, and a missing CLI means the probe's
 * assumption about the workspace is already wrong.
 *
 * @param {string} tool bare CLI name, e.g. `"eslint"`
 * @param {string} from absolute directory to search from (the spawn's `cwd`)
 * @returns {string} absolute path to the executable
 */
export function resolveWorkspaceBin(tool, from) {
  const searched = [];
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", ".bin", tool);
    searched.push(candidate);
    if (existsSync(candidate)) return candidate;
    // Stop at the repo root: anything above it is outside the workspace, and
    // a machine-global CLI is not what `pnpm exec` would have run.
    if (dir === REPO_ROOT || dir === dirname(dir)) break;
  }
  throw new Error(
    `no workspace CLI "${tool}" reachable from ${from}. Searched:\n` +
      searched.map((p) => `  ${p}`).join("\n")
  );
}
