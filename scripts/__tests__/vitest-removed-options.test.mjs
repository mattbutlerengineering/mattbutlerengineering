import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { walkFiles, DEFAULT_IGNORE_DIRS } from "../lib/repo-scan.mjs";

/**
 * A vitest option removed by a major bump is not an error — vitest ignores an
 * unknown `test` key, and TypeScript does not flag it either, because the
 * preset threads a caller's `extend` block through `mergeConfig`, which widens
 * to the loose `ViteUserConfig`. The config keeps *declaring* the behaviour
 * while nothing applies it.
 *
 * `environmentMatchGlobs` is the case this test was written for:
 * `packages/rialto/vitest.config.ts` used it to run `scripts/**` under node,
 * and after the vitest 5 bump (#5163) those files silently went back to
 * jsdom — one jsdom construction each, measured at ~1.38s on the runner.
 * `packages/config/vitest/react.js` already documents the replacement
 * (`domInclude`, which builds real `test.projects`); this test makes the dead
 * option impossible to reintroduce anywhere.
 *
 * Scope: every vitest config file, not just the default name per package. A
 * dead option is dead in `vitest.config.storybook.ts` too.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const CONFIG_NAME_RE = /^vitest\.config\.[a-z.]*(ts|mjs|js|mts|cjs)$/;

/**
 * Options vitest 5 no longer reads, each with the supported replacement to
 * name in the failure message. Add a row when a bump removes an option.
 */
const REMOVED_OPTIONS = {
  environmentMatchGlobs:
    "removed in vitest 3 and absent from vitest 5; use the `domInclude` option of " +
    "@mbe/config/vitest/react (real `test.projects`) instead",
  workspace: "renamed to `test.projects` in vitest 5 (#5163)",
  poolMatchGlobs: "removed in vitest 3; set `pool` per project in `test.projects` instead",
};

function discoverConfigs() {
  return walkFiles(REPO_ROOT, {
    ignoreDirs: DEFAULT_IGNORE_DIRS,
    match: (name) => CONFIG_NAME_RE.test(name),
  }).map((absPath) => path.relative(REPO_ROOT, absPath).split(path.sep).join("/"));
}

describe("vitest configs use no option vitest 5 has removed", () => {
  const configs = discoverConfigs();

  it("finds the vitest configs to scan", () => {
    expect(configs).toContain("packages/rialto/vitest.config.ts");
    expect(configs.length).toBeGreaterThan(10);
  });

  it.each(Object.entries(REMOVED_OPTIONS))("no config sets %s", (option, replacement) => {
    const offenders = configs.filter((relPath) =>
      new RegExp(`(^|[^\\w])${option}\\s*:`, "m").test(
        fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8")
      )
    );

    expect(offenders, `${option} is ${replacement}`).toEqual([]);
  });
});
