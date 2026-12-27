#!/usr/bin/env node

/**
 * Architecture fitness test: every service Dockerfile keeps the `turbo prune`
 * layout (ADR-080). `turbo prune` derives the workspace dependency closure from
 * the lockfile, so there are no COPY lists to keep in sync; what can still drift
 * is the layout itself, and that only shows up in a production image build.
 *
 * Usage: node scripts/check-dockerfile-deps.js
 * Exit code: 0 if every Dockerfile conforms, 1 otherwise
 */

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SERVICES = ["users", "reservations", "agent"];
const PRUNED_MANIFESTS = /^COPY\s+--from=prepare\s+\/app\/out\/json\/\s/;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

/** Stages as `{ name, lines }`, with continuations joined and comments dropped. */
function parseStages(dockerfile) {
  const lines = dockerfile
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const starts = lines.flatMap((line, index) => (/^FROM\s/i.test(line) ? [index] : []));
  return starts.map((start, i) => ({
    name: /\sAS\s+(\S+)/i.exec(lines[start])?.[1] ?? `stage ${i + 1}`,
    lines: lines.slice(start, starts[i + 1]),
  }));
}

function checkPrepare(stages, packageName, turboVersion) {
  const lines = stages.find((stage) => stage.name === "prepare")?.lines ?? [];
  const errors = [];
  if (!lines.some((l) => l.includes(`turbo prune ${packageName} --docker`))) {
    errors.push(`prepare: must run \`turbo prune ${packageName} --docker\``);
  }
  if (!lines.includes(`ARG TURBO_VERSION=${turboVersion}`)) {
    errors.push(
      `prepare: ARG TURBO_VERSION must be ${turboVersion}, matching root devDependencies.turbo`
    );
  }
  if (!lines.some((l) => l.includes("sha256sum -c"))) {
    errors.push("prepare: the turbo download must be verified with `sha256sum -c`");
  }
  return errors;
}

function checkInstall({ name, lines }, isFinal) {
  const index = lines.findIndex((l) => /^RUN\s.*\bpnpm install\b/.test(l));
  if (index === -1) return [];
  const install = lines[index];
  const errors = [];
  if (!lines.slice(0, index).some((l) => PRUNED_MANIFESTS.test(l))) {
    errors.push(`${name}: copy /app/out/json/ from prepare before \`pnpm install\``);
  }
  if (!install.includes("--frozen-lockfile")) {
    errors.push(`${name}: \`pnpm install\` needs --frozen-lockfile`);
  }
  if (!install.includes('rm -rf "$(pnpm store path)"')) {
    errors.push(`${name}: remove the pnpm store in the same RUN as the install`);
  }
  if (isFinal && !install.includes("--prod")) {
    errors.push(`${name}: the final stage must install with --prod`);
  }
  return errors;
}

/** Only `prepare` may read the build context; later stages copy `--from` it. */
function checkContextCopies({ name, lines }) {
  if (name === "prepare") return [];
  return lines
    .filter((l) => /^(COPY|ADD)\s/i.test(l) && !/\s--from=/.test(l))
    .map((l) => `${name}: ${l} reads the build context; take it from turbo prune output`);
}

/** pnpm 11+ declares patches in pnpm-workspace.yaml; no yaml parser needed to see the key. */
function hasPatches(root) {
  const path = join(root, "pnpm-workspace.yaml");
  return existsSync(path) && /^patchedDependencies:/m.test(readFileSync(path, "utf-8"));
}

function checkPatches(root) {
  if (!hasPatches(root)) return [];
  const turbo = readJson(join(root, "turbo.json"));
  const errors = [];
  if (!turbo.futureFlags?.pruneIncludesGlobalFiles) {
    errors.push("turbo.json: futureFlags.pruneIncludesGlobalFiles must be true");
  }
  if (!turbo.globalDependencies?.includes("patches/**")) {
    errors.push('turbo.json: globalDependencies must include "patches/**"');
  }
  return errors;
}

/** Pure check for a single service — returns findings, never logs or exits. */
export function checkService(serviceName, root = DEFAULT_ROOT) {
  const serviceDir = join(root, "services", serviceName);
  const dockerfilePath = join(serviceDir, "Dockerfile");

  if (!existsSync(dockerfilePath)) {
    return { serviceName, errors: [], skipped: true };
  }

  const { name: packageName } = readJson(join(serviceDir, "package.json"));
  const rootPkg = readJson(join(root, "package.json"));
  const turboVersion = rootPkg.devDependencies?.turbo?.replace(/^[\^~]/, "");
  const stages = parseStages(readFileSync(dockerfilePath, "utf-8"));
  const buildCommand = `turbo run build --filter=${packageName}...`;

  const errors = [
    ...checkPrepare(stages, packageName, turboVersion),
    ...stages.flatMap((stage, i) => [
      ...checkContextCopies(stage),
      ...checkInstall(stage, i === stages.length - 1),
    ]),
    ...(stages.some((s) => s.lines.some((l) => l.includes(buildCommand)))
      ? []
      : [`build: must run \`${buildCommand}\``]),
    ...checkPatches(root),
  ];

  return { serviceName, errors, skipped: false };
}

/**
 * Pure aggregation across services — returns per-service results plus a
 * flattened findings list for the shared reporter.
 */
export function findDockerfileDepsFindings(root = DEFAULT_ROOT, services = DEFAULT_SERVICES) {
  const results = services.map((serviceName) => checkService(serviceName, root));
  const findings = results.flatMap((result) =>
    result.skipped ? [] : result.errors.map((error) => ({ service: result.serviceName, error }))
  );
  return { results, findings };
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-dockerfile-deps.js");

if (isMain) {
  console.log("Checking service Dockerfile layout...\n");

  const { results, findings } = findDockerfileDepsFindings();

  for (const result of results) {
    if (result.skipped) {
      console.log(`  ${result.serviceName}: skipped (no Dockerfile)`);
    } else if (result.errors.length === 0) {
      console.log(`  ${result.serviceName}: turbo prune layout OK`);
    } else {
      console.log(`  ${result.serviceName}: Dockerfile layout issues:`);
      for (const error of result.errors) {
        console.log(`    - ${error}`);
      }
    }
  }

  console.log("");

  const exitCode = runCheck({
    name: "Dockerfile turbo prune layout",
    findings,
    passMessage: "PASS: All service Dockerfiles follow the turbo prune layout.",
    failMessage:
      "FAIL: Dockerfile layout check found issues (ADR-080).\n" +
      "See services/users/Dockerfile for the expected pattern.",
  });
  process.exit(exitCode);
}
