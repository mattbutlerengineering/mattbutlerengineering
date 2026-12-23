#!/usr/bin/env node
/**
 * Reproducible wall-clock & exit-code parity benchmark: tsc vs tsgo (#13266).
 *
 * Usage:
 *   node scripts/benchmark-tsgo.mjs --tsgo <path-to-tsgo> [--filter <pkg>] [--json]
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_GLOBS = [
  "apps/*/package.json",
  "services/*/package.json",
  "packages/*/package.json",
  "tools/*/package.json",
  "infrastructure/*/package.json",
];

export function extractTypecheckProjects(script) {
  if (script.includes("run-typecheck.mjs")) {
    return script.split("run-typecheck.mjs")[1].trim().split(/\s+/).filter(Boolean);
  }
  const match = script.match(/(?:-p|--project)\s+(\S+)/);
  return [match ? match[1] : "tsconfig.json"];
}

export function discoverTypecheckTargets(root = DEFAULT_ROOT) {
  const pkgPaths = execFileSync("git", ["ls-files", ...WORKSPACE_GLOBS], {
    cwd: root,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();

  const targets = [];
  for (const relPkgPath of pkgPaths) {
    const json = JSON.parse(readFileSync(join(root, relPkgPath), "utf8"));
    if (!json.scripts?.typecheck) continue;
    targets.push({
      name: json.name,
      dir: dirname(relPkgPath),
      projects: extractTypecheckProjects(json.scripts.typecheck),
    });
  }
  return targets;
}

export function formatBenchmarkMarkdown(summary) {
  const lines = [
    `# tsgo vs tsc Benchmark (${summary.tsgoVersion})`,
    "",
    "| Package | tsc (ms) | tsgo (ms) | Speedup | Exit (tsc/tsgo) |",
    "| --- | ---: | ---: | ---: | :---: |",
  ];
  for (const pkg of summary.packages) {
    const speedup = pkg.tsgoMs > 0 ? `${(pkg.tscMs / pkg.tsgoMs).toFixed(1)}x` : "-";
    lines.push(
      `| \`${pkg.name}\` | ${pkg.tscMs} | ${pkg.tsgoMs} | ${speedup} | ${pkg.tscCode}/${pkg.tsgoCode} |`
    );
  }
  lines.push(
    "",
    `- Sequential total: **${summary.sumTscMs} ms** (tsc) vs **${summary.sumTsgoMs} ms** (tsgo) — **${summary.speedup.toFixed(2)}x**`,
    `- Mismatches: **${summary.mismatches.length}/${summary.packages.length}**`,
    `- Recommendation: **${summary.mismatches.length === 0 ? "GO (staged local adoption)" : "NO-GO (investigate mismatches)"}**`
  );
  return lines.join("\n");
}

function runProjectList(bin, projects, cwd) {
  const start = performance.now();
  let code = 0;
  for (const project of projects) {
    const result = spawnSync(bin, ["--noEmit", "-p", project], { cwd, encoding: "utf8" });
    if (result.status !== 0) code = result.status ?? 1;
  }
  return { ms: Math.round(performance.now() - start), code };
}

function isMainModule() {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const idx = args.indexOf(name);
    return idx === -1 ? null : (args[idx + 1] ?? null);
  };
  const tsgoBin = flag("--tsgo") ?? "tsgo";
  const filter = flag("--filter");
  const targets = discoverTypecheckTargets(DEFAULT_ROOT).filter(
    (t) => !filter || t.name === filter
  );
  const versionRes = spawnSync(tsgoBin, ["--version"], { encoding: "utf8" });
  const tsgoVersion = (versionRes.stdout || "").trim().replace(/^Version\s+/, "") || "unknown";

  const packages = [];
  let sumTscMs = 0;
  let sumTsgoMs = 0;
  for (const target of targets) {
    const cwd = join(DEFAULT_ROOT, target.dir);
    const tscBin = join(cwd, "node_modules", ".bin", "tsc");
    if (!existsSync(tscBin)) continue;
    const tsc = runProjectList(tscBin, target.projects, cwd);
    const tsgo = runProjectList(tsgoBin, target.projects, cwd);
    sumTscMs += tsc.ms;
    sumTsgoMs += tsgo.ms;
    packages.push({
      name: target.name,
      tscMs: tsc.ms,
      tscCode: tsc.code,
      tsgoMs: tsgo.ms,
      tsgoCode: tsgo.code,
    });
  }
  const summary = {
    tsgoVersion,
    packages,
    sumTscMs,
    sumTsgoMs,
    speedup: sumTsgoMs > 0 ? +(sumTscMs / sumTsgoMs).toFixed(2) : 0,
    mismatches: packages.filter((p) => p.tscCode !== p.tsgoCode).map((p) => p.name),
  };
  process.stdout.write(
    args.includes("--json")
      ? `${JSON.stringify(summary, null, 2)}\n`
      : `${formatBenchmarkMarkdown(summary)}\n`
  );
}
