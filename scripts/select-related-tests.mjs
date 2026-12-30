#!/usr/bin/env node

/**
 * select-related-tests.mjs: which tests a change needs, per workspace package (#15041).
 *
 * Usage:
 *   node scripts/select-related-tests.mjs [--base <ref>]           print the selection as JSON
 *   node scripts/select-related-tests.mjs --run [--base <ref>]     run it (all but @mbe/scripts,
 *                                                                  see select-targeted-pin-tests.mjs)
 *   node scripts/select-related-tests.mjs --record <file> --since <ISO time> [--base <ref>]
 *       compare it with the test reports written since that time (CI's shadow record)
 *
 * Vitest's import graph finds the related tests. It does not follow file reads, child
 * processes or computed imports, so tests that use those, themselves or through a file they
 * import, always run. Anything the graph cannot judge, and any error, returns `full`.
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS_PACKAGE = "@mbe/scripts";

/**
 * @typedef {{ name: string, dir: string, deps: string[], vitest?: boolean }} Package
 * @typedef {{ path: string, status: string }} Change
 * @typedef {{ package: string, mode: "full", reason: string }
 *   | { package: string, mode: "files", files: string[], alwaysRun: string[] }} Selection
 */

/** Root files that can change how any test resolves or runs. */
const GLOBAL_FULL =
  /^(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json|turbo\.json|tsconfig[^/]*\.json|\.nvmrc|\.npmrc|patches\/.*)$/;

/** Files inside a package that its import graph does not explain. */
const PACKAGE_FULL = [
  /(?:^|\/)(?:package|turbo|tsconfig[^/]*)\.json$/,
  /(?:^|\/)vite(?:st)?\.[^/]+$/,
  /(?:^|\/)(?:test-)?setup(?:Tests)?\.[cm]?[jt]sx?$/,
  /(?:^|\/)prisma\//,
];

/** Extensions Vitest's graph follows, plus Markdown, which no module imports. */
const GRAPH_FILE = /\.(?:[cm]?[jt]sx?|css|json|md)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const UNFOLLOWED = [
  /["'](?:node:)?(?:fs|fs\/promises|child_process|worker_threads)["']/,
  /\bimport\.meta\.(?:glob|url|dirname|filename)\b/,
  /\b__(?:dirname|filename)\b/,
  /\bprocess\.cwd\b/,
  /["'][^"']+\?raw["']/,
  // import(x), importActual(x) and require(x) where x is not one plain string.
  /\b(?:import|importActual|require)(?:<[^\n]*>)?\(\s*(?!["'][^"']*["']\s*[,)])[^\s)]/,
];

/** True when a file's own code reaches files the import graph cannot see. */
export function mustAlwaysRun(source) {
  return UNFOLLOWED.some((pattern) => pattern.test(source));
}

const IMPORT = /\b(?:from|import|importActual)\b[^"'`;]*?["']((?:\.{1,2}|@)\/[^"']+)["']/g;

/** Repo path of a relative or `@/` (the package's src) import, or null when it is not a source file. */
function resolveImport(from, specifier, exists) {
  const path = specifier.startsWith("@/")
    ? posix.join(from.slice(0, from.indexOf("/src/") + 1), "src", specifier.slice(2))
    : posix.join(posix.dirname(from), specifier);
  const stem = path.replace(/\.[cm]?jsx?$/, "");
  const candidates = [path, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.mjs`];
  candidates.push(`${path}/index.ts`, `${path}/index.tsx`, `${path}/index.js`);
  return (
    candidates.find((candidate) => /\.[cm]?[jt]sx?$/.test(candidate) && exists(candidate)) ?? null
  );
}

/**
 * Whether a test, or any file it imports by path, must always run.
 * @param {{ read: (file: string) => string, exists: (file: string) => boolean }} source
 */
export function createReachCheck({ read, exists }) {
  const files = new Map();
  const inspect = (file) => {
    if (!files.has(file)) {
      const source = read(file);
      const imports = [...source.matchAll(IMPORT)].map(([, to]) => resolveImport(file, to, exists));
      files.set(file, { unfollowed: mustAlwaysRun(source), imports: imports.filter(Boolean) });
    }
    return files.get(file);
  };
  return (test) => {
    const seen = new Set([test]);
    for (const file of seen) {
      const { unfollowed, imports } = inspect(file);
      if (unfollowed) return true;
      for (const next of imports) seen.add(next);
    }
    return false;
  };
}

const inside = (dir, path) => path.startsWith(`${dir}/`);

/** Every workspace package `pkg` depends on, directly or not. */
function dependenciesOf(pkg, byName) {
  const found = new Set();
  const queue = [...pkg.deps];
  while (queue.length > 0) {
    const dependency = byName.get(queue.pop());
    if (!dependency || found.has(dependency)) continue;
    found.add(dependency);
    queue.push(...dependency.deps);
  }
  return found;
}

function fullReason(pkg, changes, byName) {
  if (pkg.vitest === false) return "Vitest does not run its tests";
  for (const { path, status } of changes) {
    if (GLOBAL_FULL.test(path)) return `${path} changed`;
    if (!inside(pkg.dir, path)) continue;
    const local = path.slice(pkg.dir.length + 1);
    if (PACKAGE_FULL.some((pattern) => pattern.test(local))) return `${path} changed`;
    if (!GRAPH_FILE.test(local)) return `${path} changed, which the import graph does not follow`;
    if (status === "D" && !TEST_FILE.test(local)) return `${path} was deleted`;
  }
  for (const dependency of dependenciesOf(pkg, byName)) {
    if (changes.some(({ path }) => inside(dependency.dir, path)))
      return `it depends on ${dependency.name}, which changed`;
  }
  return null;
}

/**
 * @param {{ changes: Change[], packages: Package[], only?: Package[],
 *   listTests: (pkg: Package, options: { related: boolean }) => Promise<string[]>,
 *   reachesUnfollowed: (test: string) => boolean }} input
 * @returns {Promise<Selection[]>}
 */
export async function selectRelatedTests({
  changes,
  packages,
  only = packages,
  listTests,
  reachesUnfollowed,
}) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const selection = [];
  for (const pkg of only) {
    const full = (reason) => selection.push({ package: pkg.name, mode: "full", reason });
    const reason = fullReason(pkg, changes, byName);
    if (reason) {
      full(reason);
      continue;
    }
    try {
      const all = await listTests(pkg, { related: false });
      if (all.length === 0) throw new Error("no tests listed");
      const files = await listTests(pkg, { related: true });
      const alwaysRun = all.filter((file) => !files.includes(file) && reachesUnfollowed(file));
      selection.push({ package: pkg.name, mode: "files", files, alwaysRun });
    } catch (error) {
      full(`selection failed: ${error.message}`);
    }
  }
  return selection;
}

/** Test files (repo-relative) Vitest finds in `pkg`; with `base`, only those the change reaches. */
export async function listVitestFiles(pkg, { root = ROOT, base } = {}) {
  const isScripts = pkg.dir === "scripts";
  const temp = mkdtempSync(join(tmpdir(), "related-tests-list-"));
  const json = join(temp, "files.json");
  try {
    await promisify(execFile)(
      process.execPath,
      [
        join(root, "node_modules/vitest/vitest.mjs"),
        "list",
        "--filesOnly",
        `--json=${json}`,
        ...(isScripts ? ["--config", "scripts/vitest.config.mjs"] : []),
        ...(base ? ["--changed", base] : []),
      ],
      { cwd: isScripts ? root : join(root, pkg.dir), maxBuffer: 64 * 1024 * 1024 }
    );
    const files = JSON.parse(readFileSync(json, "utf8")).map(({ file }) => relative(root, file));
    return [...new Set(files)].sort();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The test files a report says ran since `since`; an older entry was replayed from the turbo cache. */
function suitesSince(pkg, xml, since) {
  const prefix = pkg.dir === "scripts" ? "" : `${pkg.dir}/`;
  return [...xml.matchAll(/<testsuite\s([^>]*)>/g)]
    .map(([, attributes]) => {
      const attribute = (name) => attributes.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "";
      return {
        file: prefix + attribute("name"),
        at: Date.parse(attribute("timestamp")),
        seconds: Number(attribute("time")),
        errors: Number(attribute("errors")),
        failed: Number(attribute("failures")) + Number(attribute("errors")) > 0,
      };
    })
    .filter(({ at }) => at >= since);
}

/** Compare a selection with what one package's tests did. Null when none of them ran since `since`. */
export function summarizeRun({ pkg, xml, since, selection }) {
  const reported = suitesSince(pkg, xml, since);
  // Vitest lists errors it cannot tie to a test file as a suite of their own.
  const suites = reported.filter(({ file }) => TEST_FILE.test(file));
  if (suites.length === 0) return null;

  const selected =
    selection.mode === "full" ? null : new Set([...selection.files, ...selection.alwaysRun]);
  const leftOut = suites.filter(({ file }) => selected && !selected.has(file));
  const total = (list) => Math.round(list.reduce((sum, { seconds }) => sum + seconds, 0) * 10) / 10;
  const failedIn = (list) => list.filter(({ failed }) => failed).map(({ file }) => file);
  return {
    package: pkg.name,
    mode: selection.mode,
    ...(selection.reason ? { reason: selection.reason } : {}),
    ...(selected ? { selected: selected.size } : {}),
    ran: suites.length,
    seconds: total(suites),
    skippableSeconds: total(leftOut),
    failed: failedIn(suites),
    misses: failedIn(leftOut),
    unhandledErrors: reported.reduce(
      (sum, { file, errors }) => sum + (TEST_FILE.test(file) ? 0 : errors),
      0
    ),
  };
}

const git = (...args) =>
  execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd: ROOT, encoding: "utf8" });

/** Every workspace package. */
function listPackages() {
  const manifests = git("ls-files", "package.json", "*/package.json").trim().split("\n");
  return manifests
    .map((path) => ({
      dir: dirname(path),
      manifest: JSON.parse(readFileSync(join(ROOT, path), "utf8")),
    }))
    .filter(({ dir, manifest }) => dir !== "." && manifest.name)
    .map(({ dir, manifest }) => ({
      name: manifest.name,
      dir,
      tested: Boolean(manifest.scripts?.["test:coverage"]),
      vitest: /\bvitest\b/.test(manifest.scripts?.test ?? ""),
      deps: Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
        .filter(([, range]) => String(range).startsWith("workspace:"))
        .map(([name]) => name),
    }));
}

function listChanges(base) {
  const committed = git("diff", "--name-status", "--no-renames", `${base}...HEAD`);
  const local = git("diff", "--name-status", "--no-renames", "HEAD");
  const untracked = git("ls-files", "--others", "--exclude-standard");
  const tracked = `${committed}${local}`
    .split("\n")
    .filter(Boolean)
    .map((line) => ({ status: line[0], path: line.slice(line.indexOf("\t") + 1) }));
  const added = untracked
    .split("\n")
    .filter(Boolean)
    .map((path) => ({ status: "A", path }));
  return [...tracked, ...added];
}

/** Packages the change reaches: the ones it edits and everything that depends on them. */
function affectedPackages(changes, packages) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  return packages.filter((pkg) =>
    [pkg, ...dependenciesOf(pkg, byName)].some(({ dir }) =>
      changes.some(({ path }) => GLOBAL_FULL.test(path) || inside(dir, path))
    )
  );
}

const select = (base, changes, packages, only) =>
  selectRelatedTests({
    changes,
    packages,
    only,
    listTests: (pkg, { related }) => listVitestFiles(pkg, related ? { base } : {}),
    reachesUnfollowed: createReachCheck({
      read: (file) => readFileSync(join(ROOT, file), "utf8"),
      exists: (file) => existsSync(join(ROOT, file)),
    }),
  });

/** Run the selection. @mbe/scripts is left to select-targeted-pin-tests.mjs. */
async function runSelection(base, changes, packages) {
  const affected = affectedPackages(changes, packages).filter(
    ({ tested, name }) => tested && name !== SCRIPTS_PACKAGE
  );
  if (affected.length === 0) {
    process.stdout.write("[related-tests] no affected packages.\n");
    return 0;
  }
  const pnpm = (args, cwd = ROOT) => spawnSync("pnpm", args, { cwd, stdio: "inherit" }).status ?? 1;
  const built = pnpm([
    "turbo",
    "run",
    "build",
    ...affected.map(({ name }) => `--filter=${name}^...`),
  ]);
  if (built !== 0) return built;
  const generated = pnpm([
    ...["turbo", "run", "db:generate"],
    ...affected.map(({ name }) => `--filter=${name}`),
  ]);
  if (generated !== 0) return generated;

  const results = [];
  const selection = await select(base, changes, packages, affected);
  const full = selection.filter(({ mode }) => mode === "full");
  for (const { package: name, reason } of full)
    process.stdout.write(`[related-tests] ${name}: all tests, ${reason}\n`);
  if (full.length > 0)
    results.push(
      pnpm([
        ...["turbo", "run", "test:coverage", "--continue", "--concurrency=2"],
        ...full.map(({ package: name }) => `--filter=${name}`),
      ])
    );
  for (const entry of selection) {
    if (entry.mode === "full") continue;
    const { dir } = packages.find(({ name }) => name === entry.package);
    const files = [...entry.files, ...entry.alwaysRun].map((file) => relative(dir, file));
    process.stdout.write(`[related-tests] ${entry.package}: ${files.length} test file(s)\n`);
    if (files.length > 0) results.push(pnpm(["exec", "vitest", "run", ...files], join(ROOT, dir)));
  }
  return results.find((result) => result !== 0) ?? 0;
}

/** Every test report under a package, joined: hospitality writes one per shard. */
function readReports({ dir }) {
  const reports = join(ROOT, dir, "test-results");
  if (!existsSync(reports)) return "";
  return readdirSync(reports)
    .filter((name) => /^junit(?!-storybook).*\.xml$/.test(name))
    .map((name) => readFileSync(join(reports, name), "utf8"))
    .join("\n");
}

async function recordRun(base, changes, packages, since) {
  const ran = packages
    .map((pkg) => ({ pkg, xml: readReports(pkg) }))
    .filter(({ pkg, xml }) => suitesSince(pkg, xml, since).length > 0);
  const selection = await select(
    base,
    changes,
    packages,
    ran.map(({ pkg }) => pkg)
  );
  return ran.map(({ pkg, xml }, index) =>
    summarizeRun({ pkg, xml, since, selection: selection[index] })
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "origin/main" },
      run: { type: "boolean", default: false },
      record: { type: "string" },
      since: { type: "string" },
    },
  });
  const packages = listPackages();
  const changes = listChanges(values.base);
  if (values.run) {
    process.exitCode = await runSelection(values.base, changes, packages);
  } else if (values.record) {
    const since = Date.parse(values.since ?? "");
    if (Number.isNaN(since)) throw new Error("--record needs --since <ISO time>");
    const record = {
      sha: process.env.GITHUB_SHA ?? git("rev-parse", "HEAD").trim(),
      run: process.env.GITHUB_RUN_ID ?? null,
      packages: await recordRun(values.base, changes, packages, since),
    };
    writeFileSync(values.record, `${JSON.stringify(record, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  } else {
    const affected = affectedPackages(changes, packages).filter(({ tested }) => tested);
    const selection = await select(values.base, changes, packages, affected);
    process.stdout.write(`${JSON.stringify(selection, null, 2)}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
