import { describe, expect, it } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import config from "../vitest.config.ts";

const appRoot = fileURLToPath(new URL("../", import.meta.url));

/**
 * The dom project runs on `domPool: "vmThreads"`, which builds jsdom once per worker
 * instead of once per test file (#10009). A VM window is not a plain jsdom window, and
 * three patterns cannot work in one. Each was measured, not guessed:
 *
 * - **`window.location` stubs.** In a VM window `location` is a non-configurable accessor
 *   and `location.reload` is own, non-configurable and non-writable (WebIDL
 *   `[LegacyUnforgeable]`), so `defineProperty`, assignment and `vi.spyOn` all throw
 *   `Cannot redefine property: location`.
 * - **`withTimeZone()` zone pins.** Node's re-read of `process.env.TZ` does not reach a VM
 *   context's `Date`/`Intl` intrinsics. Inside one, the variable reads back as the new zone
 *   while `Intl.DateTimeFormat().resolvedOptions().timeZone` stays `UTC`, so the pin is
 *   inert. A file that pins a zone and then runs in UTC is lying whether or not its
 *   assertions happen to notice, which is why this bars the pin and not the failure.
 * - **Restoring an overridden `window` property by deleting it.** A delete restores only
 *   what the property shadowed, and against a non-configurable own property it fails
 *   outright, leaving the override in place for every later test in the file.
 *
 * A file carrying one of these belongs in `domPoolExclude`, which moves it to the
 * `dom-default-pool` project with its assertions unchanged. Without this guard a new test
 * using one of these patterns fails inside the pool for a reason that looks like anything
 * but its cause.
 *
 * This lives under `scripts/` as `.mjs` on purpose: it imports `vitest.config.ts`, and
 * pulling that into `tsconfig.test.json`'s program drags in `vitest/config` and
 * `@vitejs/plugin-react` declarations that change which `expect` typings win, which breaks
 * unrelated files (measured: four TS2345 errors in `WaitlistPage.test.tsx`). `scripts/**` is
 * in the vitest `include` and outside the typechecked `src`, so the import stays runtime-only.
 */
const BARRED_PATTERNS = [
  {
    cause: "stubs window.location, which is [LegacyUnforgeable] in a VM window",
    pattern:
      /defineProperty\(\s*window,\s*["']location["']|window\.location\s*=|spyOn\(\s*window\.location/,
  },
  {
    cause: "pins a time zone with withTimeZone(), which is inert in a VM context",
    pattern: /\bwithTimeZone\(/,
  },
  {
    cause: "restores a window property by deleting it, which is not a restore",
    pattern: /deleteProperty\(\s*window,|delete window\./,
  },
];

/**
 * The `dom` project is the pooled one; `dom-default-pool` and `node` are not. Returns null
 * when that project is not on a per-worker pool, because then none of these patterns is a
 * problem and there is nothing to check. That keeps a revert of `domPool` clean: a guard
 * that failed with the pool switched off would block the one change that makes it safe
 * again.
 */
function pooledProject() {
  const dom = (config.test?.projects ?? []).find((project) => project?.test?.name === "dom");
  if (!dom) throw new Error("no `dom` project in vitest.config.ts: has the split changed?");
  if (dom.test.pool !== "vmThreads") return null;
  return { include: dom.test.include, exclude: dom.test.exclude ?? [] };
}

/**
 * The files the pooled project actually runs. `domPoolExclude` entries are compared as
 * exact paths, which the glob-free assertion below keeps valid.
 */
function pooledFiles(project) {
  const { include, exclude } = project;
  const excluded = new Set(exclude);
  return [...new Set(include.flatMap((pattern) => globSync(pattern, { cwd: appRoot })))]
    .filter((relative) => !excluded.has(relative))
    .sort();
}

describe("every pooled dom test file can run in a VM window", () => {
  const project = pooledProject();

  it.runIf(project)(
    "keeps domPoolExclude entries glob-free, so exact-path exclusion is sound",
    () => {
      const globbed = project.exclude
        .filter((entry) => entry.startsWith("src/"))
        .filter((entry) => /[*?[\]{}]/.test(entry));

      expect(globbed).toEqual([]);
    }
  );

  it.runIf(project).each(BARRED_PATTERNS)("no pooled file $cause", ({ pattern }) => {
    const offenders = pooledFiles(project).filter((relative) =>
      pattern.test(readFileSync(join(appRoot, relative), "utf8"))
    );

    expect(offenders).toEqual([]);
  });

  // A silently-empty file list would pass every assertion above, so pin the floor and
  // prove the exclusion actually removes files rather than the globs matching nothing.
  it.runIf(project)("scans the pooled files it is meant to scan", () => {
    const pooled = pooledFiles(project);
    const excluded = project.exclude.filter((entry) => entry.startsWith("src/"));

    expect(pooled.length).toBeGreaterThan(300);
    expect(excluded.length).toBeGreaterThan(0);
    expect(pooled).not.toContain("src/pages/AvailabilityPage.test.tsx");
  });

  // With the pool off there is nothing to guard, but a silent zero-test file would also
  // look like that, so say which case this run is.
  it("states whether the dom project is pooled", () => {
    expect(typeof (project === null)).toBe("boolean");
    console.log(
      project ? "dom project is pooled: guard active" : "dom project not pooled: guard inert"
    );
  });
});
