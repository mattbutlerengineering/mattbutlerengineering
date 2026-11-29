import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { walkFiles, DEFAULT_IGNORE_DIRS } from "../lib/repo-scan.mjs";

/**
 * `@mbe/config/vitest/react` defaults every included file to jsdom, and a jsdom
 * construction plus the package's `setupFiles` is paid once per test file.
 * `domInclude` (#10158) splits the config into a `dom` project (those globs) and
 * a `node` project (everything else, node environment, no setup files), so a
 * test file that never touches the DOM stops paying for one.
 *
 * Measured on `apps/rialto-web` (116 files, 1058 tests) when this test was
 * added: vitest attributed 48% of a 36.4s local run to `environment` and 10% to
 * `setup`, and in CI the same task showed `environment` at 44% of 120.5s. Every
 * react-preset package that lacked `domInclude` showed 41-56%.
 *
 * Without this guard the omission has no symptom at all: the suite passes, only
 * slower. A package whose every included file genuinely needs the DOM opts out
 * by listing its own include globs in `domInclude` — explicit, and still loud
 * ("document is not defined") if a later file is added outside them. A config
 * that sets a node `environment` outright needs neither.
 *
 * This matches the config SOURCE rather than a resolved config object: these
 * files import `@vitejs/plugin-react` and workspace packages, so loading all of
 * them here would be slow and would couple this node-environment suite to every
 * app's vite graph. A bare substring match would be defeated by a mention in
 * prose (`// domInclude: not needed here`), so comments are stripped first and
 * the option must appear at a property position. The residual gap is a config
 * that declares the option and then overrides it through `extend`, which
 * `splitByDom` does not read anyway.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const CONFIG_NAME_RE = /^vitest\.config\.[a-z.]*(ts|mjs|js|mts|cjs)$/;

/**
 * Blanks comments, keeping everything else byte-for-byte. A single pass, not two
 * regexes: a glob inside a line comment (`scripts/**`) opens a block comment as
 * far as a regex is concerned, and stripping blocks first then swallows the rest
 * of the file up to the next `*\/` — which silently ate `domInclude` out of
 * `packages/rialto/vitest.config.ts` while this test was being written.
 */
function stripComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const two = source.slice(i, i + 2);
    if (two === "//") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (two === "/*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      out += " ";
      continue;
    }
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      out += ch;
      i += 1;
      while (i < source.length && source[i] !== ch) {
        if (source[i] === "\\") {
          out += source[i];
          i += 1;
        }
        if (i < source.length) {
          out += source[i];
          i += 1;
        }
      }
      if (i < source.length) {
        out += source[i];
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** `domInclude` at a property position, not merely mentioned somewhere. */
const DOM_INCLUDE_RE = /(^|[\s,{])domInclude\s*:/;

/** A config that asks for a non-DOM environment outright needs no split. */
const NODE_ENVIRONMENT_RE = /(^|[\s,{])environment\s*:\s*["']node["']/;

function discoverReactPresetConfigs() {
  return walkFiles(REPO_ROOT, {
    ignoreDirs: DEFAULT_IGNORE_DIRS,
    match: (name) => CONFIG_NAME_RE.test(name),
  })
    .map((file) => {
      const source = fs.readFileSync(file, "utf8");
      return {
        file: path.relative(REPO_ROOT, file),
        source,
        code: stripComments(source),
      };
    })
    .filter(({ source }) => source.includes("@mbe/config/vitest/react"));
}

describe("react vitest preset consumers", () => {
  it("finds the react-preset configs to check", () => {
    expect(discoverReactPresetConfigs().length).toBeGreaterThan(0);
  });

  it.each(discoverReactPresetConfigs())(
    "$file declares domInclude so DOM-free test files skip jsdom",
    (config) => {
      if (NODE_ENVIRONMENT_RE.test(config.code)) return;
      expect(
        DOM_INCLUDE_RE.test(config.code),
        `${config.file} uses @mbe/config/vitest/react without a \`domInclude:\` option, so ` +
          "every included test file constructs jsdom and runs the package's setupFiles. List " +
          "the globs that need the DOM (see apps/hospitality/vitest.config.ts); files left out " +
          'run under node and fail loudly with "document is not defined" if they need it. A ' +
          "mention in a comment or a string does not count."
      ).toBe(true);
    }
  );
});
