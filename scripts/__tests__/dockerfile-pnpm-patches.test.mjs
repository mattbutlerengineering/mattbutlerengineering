import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { readWorkspaceConfig } from "./helpers/workspace-config.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

/**
 * Every Dockerfile that runs `pnpm install` must also COPY the `patches/`
 * directory into its build context.
 *
 * pnpm reads `pnpm.patchedDependencies` out of the root package.json and hashes
 * each referenced patch file *during install*. If the file is absent, install
 * aborts before resolving anything:
 *
 *   ENOENT: no such file or directory,
 *   open '/app/patches/@stryker-mutator__vitest-runner@10.0.0.patch'
 *   command exited with code 254
 *
 * On 2026-09-22 this broke every DigitalOcean service build for hours. The
 * Dockerfiles copied `package.json` (which declares the patch) but not
 * `patches/`, so the declaration pointed at a file that did not exist in the
 * image. The failure was especially expensive to diagnose because DO does not
 * surface the exit code — it reports `BuildJobTerminated` / "This often happens
 * due to resource exhaustion", which sent the investigation toward build memory
 * and DO capacity rather than a missing file. The real error is only visible in
 * `doctl apps logs <app> <component> --type=build`.
 *
 * Keyed on the real files, so adding a second patch, or a new service whose
 * Dockerfile forgets the COPY, fails here instead of in production.
 */
const PATCHED = readWorkspaceConfig().patchedDependencies ?? {};

/** Recursively collect Dockerfiles, skipping dependency and artifact dirs. */
function findDockerfiles(dir, found = []) {
  const SKIP = new Set(["node_modules", ".git", "dist", "coverage", ".turbo", ".claude"]);
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) findDockerfiles(full, found);
    else if (entry === "Dockerfile" || entry.startsWith("Dockerfile.")) found.push(full);
  }
  return found;
}

describe("Dockerfiles and pnpm patchedDependencies", () => {
  it("declares at least one patched dependency (otherwise this guard is vacuous)", () => {
    // If this ever legitimately drops to zero, delete this file rather than
    // letting it pass silently while asserting nothing.
    expect(Object.keys(PATCHED).length).toBeGreaterThan(0);
  });

  it("every referenced patch file actually exists in the repo", () => {
    for (const [dep, patchPath] of Object.entries(PATCHED)) {
      expect(
        () => readFileSync(resolve(ROOT, patchPath), "utf8"),
        `${dep} points at ${patchPath}, which is missing`
      ).not.toThrow();
    }
  });

  // A stage gets patches/ either by copying the directory or, in the turbo
  // prune layout (ADR-080), with the pruned manifests in out/json.
  const PATCH_SOURCE = /^\s*COPY\s+(?:patches\b|--from=prepare\s+\/app\/out\/json\/)/m;

  it("every stage running `pnpm install` gets patches/ first", () => {
    const offenders = [];
    for (const file of findDockerfiles(ROOT)) {
      for (const stage of readFileSync(file, "utf8").split(/^(?=FROM )/m)) {
        const install = stage.search(/^\s*RUN\s+.*\bpnpm install\b/m);
        if (install === -1) continue;
        if (!PATCH_SOURCE.test(stage.slice(0, install)))
          offenders.push(`${relative(ROOT, file)}: ${stage.split("\n")[0]}`);
      }
    }
    expect(offenders, `stages install without patches/: ${offenders.join(", ")}`).toEqual([]);
  });

  it("turbo prune is configured to put patches/ into the pruned output", () => {
    const turbo = JSON.parse(readFileSync(resolve(ROOT, "turbo.json"), "utf8"));
    expect(turbo.globalDependencies).toContain("patches/**");
    expect(turbo.futureFlags.pruneIncludesGlobalFiles).toBe(true);
  });
});
