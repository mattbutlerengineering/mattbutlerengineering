#!/usr/bin/env node

/**
 * cloud-session-bootstrap.mjs — SessionStart hook body (#8169). Cloud/CCR
 * sessions start with no built workspace `dist/` and often no `node_modules`,
 * so `@mbe/*` imports fail until `pnpm install --frozen-lockfile` +
 * `pnpm build --filter @mbe/cli...` are run by hand. This runs them, only
 * when `CLAUDE_CODE_REMOTE=true`. A local session is a true no-op that
 * spawns nothing; a cloud session always runs the build, even when
 * `node_modules` was installed from this checkout's own lockfile, because a
 * matching lockfile proves third-party deps are current but not that a
 * workspace package's own pre-baked `dist/` matches this checkout's commit
 * (only the slower install step is skipped on a match). Never fails the
 * session: errors are logged and exit is 0.
 *
 * `node_modules` existing is NOT evidence that the checkout's dependencies are
 * installed. The container image ships a pre-baked `node_modules`, so a
 * session whose checkout has moved past the image gated the install on a
 * directory that was already there and ran its gates against a stale tree.
 * Measured 2026-11-28: an image baked on 11-23 22:34 against a session on
 * 11-28. `services/agent` had no link for `@modelcontextprotocol/sdk` even
 * though the store held it, so `pnpm lint` and `pnpm typecheck` both failed
 * with 13 `TS2307`s that had nothing to do with the session's own work.
 * `01373cd` (11-25, #9734) added that dependency and changed the lockfile, so
 * any image older than it ships a tree that cannot resolve it.
 *
 * So the decision reads provenance, not presence: pnpm records the lockfile it
 * last installed from at `node_modules/.pnpm/lock.yaml`, and a tree installed
 * from a different one (or one whose provenance cannot be read) is repaired.
 * `pnpm install --frozen-lockfile` is idempotent and took 4.6 s on an
 * already-current tree, so the cost of being wrong in this direction is small
 * and the cost of being wrong in the other is a spuriously red gate.
 *
 * Linked worktrees are handled separately (`pnpm bootstrap:worktree`).
 */

import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunGit, dataDir, pullDataBranch, pushDataBranch } from "./metrics-data.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const INSTALL_COMMAND = Object.freeze({
  cmd: "pnpm",
  args: Object.freeze(["install", "--frozen-lockfile"]),
});
const BUILD_COMMAND = Object.freeze({
  cmd: "pnpm",
  args: Object.freeze(["build", "--filter", "@mbe/cli..."]),
});

export const CLOUD_BOOTSTRAP_COMMANDS = Object.freeze([INSTALL_COMMAND, BUILD_COMMAND]);

/** Where pnpm records the lockfile it last installed from, relative to the repo root. */
export const LAST_INSTALL_LOCKFILE = join("node_modules", ".pnpm", "lock.yaml");

/**
 * Whether the `pnpm install --frozen-lockfile` step is needed: true for a
 * cloud session (`CLAUDE_CODE_REMOTE=true`) whose `node_modules` is absent,
 * was installed from a different lockfile than this checkout carries, or
 * cannot be traced to one. This says nothing about the build step — see
 * `runCloudSessionBootstrap`, which runs that regardless, because a matching
 * lockfile only proves third-party deps are current, not that a workspace
 * package's own `dist/` was built from this checkout's source.
 *
 * `installedLockfileMatches` is `undefined` when the provenance is unreadable;
 * that repairs rather than trusts the tree, because a pre-baked `node_modules`
 * is indistinguishable from a current one by presence alone.
 *
 * @param {{env?: Record<string,string|undefined>, hasNodeModules: boolean, installedLockfileMatches?: boolean}} args
 */
export function shouldBootstrapCloudSession({ env, hasNodeModules, installedLockfileMatches }) {
  if (typeof hasNodeModules !== "boolean") {
    throw new TypeError("shouldBootstrapCloudSession: hasNodeModules must be a boolean");
  }
  if (env?.CLAUDE_CODE_REMOTE !== "true") return false;
  if (!hasNodeModules) return true;
  return installedLockfileMatches !== true;
}

/**
 * Whether `node_modules` was installed from the lockfile this checkout
 * carries. `undefined` when either file cannot be read -- provenance unknown.
 *
 * @returns {boolean|undefined}
 */
function installedFromThisLockfile({ repoRoot, readText }) {
  try {
    return (
      readText(join(repoRoot, LAST_INSTALL_LOCKFILE)) === readText(join(repoRoot, "pnpm-lock.yaml"))
    );
  } catch {
    return undefined;
  }
}

/**
 * Runs the decision and, when due, the install + build. Returns
 * `{ ran, ok }`; never throws (a failed step is logged to stderr).
 */
export function runCloudSessionBootstrap({
  env = process.env,
  repoRoot = REPO_ROOT,
  exists = existsSync,
  readText = (path) => readFileSync(path, "utf8"),
  exec = execFileSync,
  repairPnpm = () => ({ ran: false, ok: true }),
  log = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  if (env?.CLAUDE_CODE_REMOTE !== "true") {
    return { ran: false, ok: true };
  }
  const hasNodeModules = exists(join(repoRoot, "node_modules"));
  const installedLockfileMatches = hasNodeModules
    ? installedFromThisLockfile({ repoRoot, readText })
    : undefined;
  const needsInstall = shouldBootstrapCloudSession({
    env,
    hasNodeModules,
    installedLockfileMatches,
  });
  // The build always runs for a cloud session, lockfile match or not: a
  // matching lockfile only proves third-party deps are current, never that a
  // pre-baked workspace package `dist/` (e.g. `@mbe/types`) was built from
  // this checkout's own commit — a schema change with no lockfile diff can
  // still leave a stale `dist/` behind it. Re-running the build is cheap even
  // when nothing changed: turbo's own content-hash cache answers a clean tree
  // in well under a second ("FULL TURBO"), so there is no real cost to paying
  // for that guarantee every time.
  const commands = needsInstall ? CLOUD_BOOTSTRAP_COMMANDS : [BUILD_COMMAND];

  log(
    needsInstall
      ? hasNodeModules
        ? "cloud-session-bootstrap: node_modules was not installed from this checkout's lockfile — installing and building @mbe/cli..."
        : "cloud-session-bootstrap: no node_modules — installing and building @mbe/cli..."
      : "cloud-session-bootstrap: refreshing @mbe/cli... in case a pre-baked dist/ is stale"
  );
  try {
    repairPnpm();
  } catch (err) {
    log(`cloud-session-bootstrap: pnpm native-binary repair step threw (${err.message}).`);
  }
  try {
    for (const { cmd, args } of commands) {
      exec(cmd, args, { cwd: repoRoot, stdio: ["ignore", 2, 2] });
    }
  } catch (err) {
    log(
      `cloud-session-bootstrap: failed (${err.message}); run \`pnpm bootstrap:worktree\` manually.`
    );
    return { ran: true, ok: false };
  }
  return { ran: true, ok: true };
}

/**
 * Whether `path`'s first bytes are neither an ELF header nor a `#!` shebang —
 * i.e. a shebang-less `sh` script that only a shell or glibc's `execvp`
 * retries on `ENOEXEC`, not a direct `execve`. Unreadable fails closed
 * (`false`): nothing to repair if the path can't be read anyway.
 */
export function isShebanglessPlaceholder(path, readBytes = (p) => readFileSync(p)) {
  let buf;
  try {
    buf = readBytes(path);
  } catch {
    return false;
  }
  if (!buf || buf.length < 2) return false;
  const isElf = buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;
  const isShebang = buf[0] === 0x23 && buf[1] === 0x21; // "#!"
  return !isElf && !isShebang;
}

/**
 * pnpm 12 self-manages the exact version a repo's `packageManager` field
 * pins under its own data dir (`$PNPM_HOME`, else `$XDG_DATA_HOME/pnpm`,
 * else `~/.local/share/pnpm`) as `.tools/pnpm/<version>/bin/pnpm`, replacing
 * that file's shebang-less placeholder with a native binary via a
 * postinstall script — see that file's own header comment. An install that
 * blocks lifecycle scripts (common in a sandboxed container) leaves the
 * placeholder in place. A shell or glibc's `execvp` retries a shebang-less
 * `ENOEXEC` under `/bin/sh`, which is how `pnpm run <script>` keeps working
 * through it — but Turbo's Rust process spawner calls `execve` with no such
 * retry, so every `turbo run build` task that shells out through this path
 * (every workspace package's build, via `pnpm build --filter ...`) fails
 * with `Exec format error (os error 8)` until the placeholder is replaced
 * (#14035). This replays pnpm's own `install.js`, a no-op once the binary is
 * already native. Never throws — a failed repair is logged.
 */
export function repairPnpmNativeBinary({
  repoRoot = REPO_ROOT,
  env = process.env,
  readText = (path) => readFileSync(path, "utf8"),
  readBytes = (path) => readFileSync(path),
  exists = existsSync,
  exec = execFileSync,
  homedir: getHomedir = homedir,
  log = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  let packageManager;
  try {
    packageManager = JSON.parse(readText(join(repoRoot, "package.json"))).packageManager;
  } catch {
    return { ran: false, ok: true }; // unreadable/malformed package.json — nothing to repair
  }
  const pinned = /^pnpm@(\S+)/.exec(packageManager ?? "");
  if (!pinned) return { ran: false, ok: true };
  const version = pinned[1];

  const home =
    env.PNPM_HOME ||
    (env.XDG_DATA_HOME
      ? join(env.XDG_DATA_HOME, "pnpm")
      : join(getHomedir(), ".local", "share", "pnpm"));
  const toolDir = join(home, ".tools", "pnpm", version);
  const binPath = join(toolDir, "bin", "pnpm");
  // A fresh container has not fetched the pinned version yet. Any `pnpm` call
  // in the repo fetches it, so make that call now: otherwise the placeholder
  // arrives with the install that follows, after this repair has run (#14097).
  if (!exists(binPath)) {
    try {
      exec("pnpm", ["--version"], { cwd: repoRoot, stdio: "pipe" });
    } catch (err) {
      log(`cloud-session-bootstrap: \`pnpm --version\` failed for ${version} (${err.message}).`);
    }
  }
  if (!exists(binPath) || !isShebanglessPlaceholder(binPath, readBytes)) {
    return { ran: false, ok: true };
  }

  const pnpmPkgDir = join(toolDir, "node_modules", "pnpm");
  const installJs = join(pnpmPkgDir, "install.js");
  if (!exists(installJs)) return { ran: false, ok: true };
  try {
    exec("node", [installJs], { cwd: pnpmPkgDir, stdio: "pipe" });
    log(`cloud-session-bootstrap: repaired pnpm's self-managed ${version} binary (#14035).`);
    return { ran: true, ok: true };
  } catch (err) {
    log(`cloud-session-bootstrap: pnpm native-binary repair failed (${err.message}).`);
    return { ran: true, ok: false };
  }
}

/**
 * Check out the metrics-data branch (scripts/metrics-data.mjs) in a cloud
 * session, so routines read and write telemetry there with no prompt change.
 * Local sessions are a no-op. Never throws: a failed pull is logged, and any
 * later metrics-store call fails loudly with the pull command (no fallback to
 * main, which no longer carries telemetry, #9815).
 */
export function runMetricsDataPull({
  env = process.env,
  pull = () => pullDataBranch({ root: REPO_ROOT, runGit: createRunGit(REPO_ROOT) }),
  log = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  if (env?.CLAUDE_CODE_REMOTE !== "true") return { ran: false, ok: true };
  try {
    pull();
    return { ran: true, ok: true };
  } catch (err) {
    log(
      `cloud-session-bootstrap: metrics-data pull failed (${err.message}); run \`node scripts/metrics-data.mjs pull\` manually.`
    );
    return { ran: true, ok: false };
  }
}

/**
 * Stop-hook safety net: push any metric rows a cloud session wrote to
 * .metrics-data/ but never pushed, so a routine that skips its persist step
 * does not lose them with the ephemeral checkout. A no-op when nothing
 * changed. Local sessions and sessions without a checkout do nothing. Never
 * throws.
 */
export function runMetricsDataPush({
  env = process.env,
  hasCheckout = existsSync(join(dataDir(REPO_ROOT), ".git")),
  push = (message) => pushDataBranch({ root: REPO_ROOT, message, runGit: createRunGit(REPO_ROOT) }),
  log = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  if (env?.CLAUDE_CODE_REMOTE !== "true" || !hasCheckout) return { ran: false, ok: true };
  try {
    push(`chore(metrics): cloud session ${new Date().toISOString().slice(0, 10)}`);
    return { ran: true, ok: true };
  } catch (err) {
    log(`cloud-session-bootstrap: metrics-data push failed (${err.message}).`);
    return { ran: true, ok: false };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes("--push-metrics")) {
      runMetricsDataPush();
    } else {
      runCloudSessionBootstrap({ repairPnpm: repairPnpmNativeBinary });
      runMetricsDataPull();
    }
  } catch (err) {
    console.error(`[cloud-session-bootstrap] ${err.message}`);
  }
  process.exit(0);
}
