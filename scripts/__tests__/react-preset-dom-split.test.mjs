import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { walkFiles, DEFAULT_IGNORE_DIRS } from "../lib/repo-scan.mjs";

/**
 * `@mbe/config/vitest/react` defaults to jsdom for EVERY included file, and a
 * jsdom construction plus the package's `setupFiles` is paid once per test
 * file. `domInclude` (#10158) splits the config into a `dom` project (those
 * globs) and a `node` project (everything else, node environment, no setup
 * files), so a test file that never touches the DOM stops paying for one.
 *
 * Measured on `apps/rialto-web` (116 files, 1058 tests) at the time this test
 * was added: `environment` was 48% and `setup` 10% of a 36.4s local run —
 * 59% of the suite spent building an environment most files never use. In CI
 * the same task is 120.5s of the `Test (Node 22, rest)` leg.
 *
 * Without this guard the omission is invisible: the suite passes, only slower.
 * A package whose every included file genuinely needs the DOM opts out by
 * listing its own include globs in `domInclude` — that is explicit, and it
 * still fails loudly ("document is not defined") if a later file is added
 * outside them.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const CONFIG_NAME_RE = /^vitest\.config\.[a-z.]*(ts|mjs|js|mts|cjs)$/;

/** Configs that use the react preset but set a non-DOM `environment` outright. */
const NODE_ENVIRONMENT_RE = /environment:\s*["']node["']/;

function discoverReactPresetConfigs() {
  return walkFiles(REPO_ROOT, {
    ignoreDirs: DEFAULT_IGNORE_DIRS,
    match: (name) => CONFIG_NAME_RE.test(name),
  })
    .map((file) => ({
      file: path.relative(REPO_ROOT, file),
      source: fs.readFileSync(file, "utf8"),
    }))
    .filter(({ source }) => source.includes("@mbe/config/vitest/react"));
}

describe("react vitest preset consumers", () => {
  it("finds the react-preset configs to check", () => {
    expect(discoverReactPresetConfigs().length).toBeGreaterThan(0);
  });

  it.each(discoverReactPresetConfigs())(
    "$file declares domInclude so DOM-free test files skip jsdom",
    ({ file, source }) => {
      if (NODE_ENVIRONMENT_RE.test(source)) return;
      expect(
        source.includes("domInclude"),
        `${file} uses @mbe/config/vitest/react without \`domInclude\`, so every included ` +
          "test file constructs jsdom and runs the package's setupFiles. List the globs " +
          "that need the DOM (see apps/hospitality/vitest.config.ts); files left out run " +
          'under node and fail loudly with "document is not defined" if they need it.'
      ).toBe(true);
    }
  );
});
