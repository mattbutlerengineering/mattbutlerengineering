import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** A file every rialto consumer resolves through `default` -> dist/ (#10179). */
export const RIALTO_DIST_MARKER = "packages/rialto/dist/lib/providers/index.js";

/** rialto plus the workspace packages it depends on, built from the repo root. */
export const RIALTO_BUILD_ARGS = [
  "build",
  "--filter",
  "@mattbutlerengineering/rialto^...",
  "--filter",
  "@mattbutlerengineering/rialto",
];

/** Where rialto's shared chunks land; a development build adds a jsx-dev-runtime chunk. */
export const RIALTO_CHUNKS_DIR = "packages/rialto/dist/lib/chunks";

/**
 * True when rialto's dist/ was built in development mode (a cloud session's
 * postinstall does this). Playwright cannot load it: `require("react")` throws
 * inside the rolldown runtime (#10837). A missing directory is not dev mode.
 */
export function isDevModeDist({ root, list = readdirSync }) {
  try {
    return list(join(root, RIALTO_CHUNKS_DIR)).some((f) => f.startsWith("jsx-dev-runtime-"));
  } catch {
    return false;
  }
}

/**
 * Build rialto's closure when its dist/ is absent (a fresh cloud session) or was
 * built in development mode; a no-op when a production dist is present, as in CI
 * where the Build job runs first. Throws, never skips, when the artifact still is
 * not there, or still is development-mode, afterwards.
 */
export function ensureWorkspaceBuild({
  root,
  exists = existsSync,
  run = spawnSync,
  env = process.env,
  list = readdirSync,
}) {
  const marker = join(root, RIALTO_DIST_MARKER);
  if (exists(marker) && !isDevModeDist({ root, list })) return "present";
  const result = run("pnpm", RIALTO_BUILD_ARGS, {
    cwd: root,
    stdio: "inherit",
    env: { ...env, NODE_ENV: "production" },
  });
  if (result.status !== 0 || !exists(marker)) {
    throw new Error(
      `packages/rialto/dist is missing and building it failed. ` +
        `Run from the repo root: pnpm ${RIALTO_BUILD_ARGS.join(" ")}`
    );
  }
  if (isDevModeDist({ root, list })) {
    throw new Error(
      `packages/rialto/dist is still a development-mode build after rebuilding it. ` +
        `Run from the repo root: NODE_ENV=production pnpm ${RIALTO_BUILD_ARGS.join(" ")}`
    );
  }
  return "built";
}
