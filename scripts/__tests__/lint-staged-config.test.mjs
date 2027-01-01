import { describe, it, expect, beforeAll } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import config from "../../lint-staged.config.js";
import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const abs = (rel) => resolve(ROOT, rel);

const TS_GLOB = "**/*.{ts,tsx}";
const MJS_GLOB = "**/*.mjs";
const CSS_GLOB = "**/*.css";
const OTHER_GLOB = Object.keys(config).find((k) => ![TS_GLOB, MJS_GLOB, CSS_GLOB].includes(k));

/** The commands lint-staged would run for one staged path. */
const commandsFor = (glob, files) => config[glob](files.map(abs));
const joined = (glob, files) => commandsFor(glob, files).join("\n");

describe("lint-staged formats every staged file it claims to handle", () => {
  it("prettifies a ts file inside a recognised package", () => {
    expect(joined(TS_GLOB, ["packages/rialto/src/index.ts"])).toContain("prettier");
  });

  it("prettifies a ts file OUTSIDE apps/packages/services/tools", () => {
    // The regression this pins. `groupByPackage` only recognises those four
    // top-level dirs, so an infrastructure/ file used to yield an empty
    // command list: lint-staged printed "**/*.{ts,tsx} — 1 file" and then
    // ran nothing at all. CI's repo-wide `prettier --check .` was the first
    // thing that disagreed, one push later.
    const cmds = commandsFor(TS_GLOB, ["infrastructure/pulumi/index.ts"]);
    expect(cmds.length).toBeGreaterThan(0);
    expect(cmds.join("\n")).toContain("prettier");
  });

  it("still lints, not just formats, a file in a recognised package", () => {
    expect(joined(TS_GLOB, ["packages/rialto/src/index.ts"])).toContain("eslint --fix");
  });

  it("runs eslint before prettier so formatting is what lands", () => {
    const text = joined(TS_GLOB, ["packages/rialto/src/index.ts"]);
    expect(text.indexOf("eslint --fix")).toBeLessThan(text.indexOf("prettier"));
  });

  it("emits nothing when only generated files are staged", () => {
    expect(commandsFor(TS_GLOB, ["services/users/src/generated/client.ts"])).toEqual([]);
  });

  // Both real ESLint checks run concurrently in beforeAll and invoke the package's
  // resolved eslint binary directly (skipping bash/pnpm/Corepack wrapper startup)
  // while asserting the exact `pnpm --dir <pkg> exec eslint --fix ...` command
  // lint-staged emits.
  let printedRuleConfig;
  let suppressionsLintError = null;
  const scopedRuleFile = "apps/hospitality/src/i18n/runtime.tsx";
  const suppressionsFile = "apps/hospitality/e2e/timeline-phone-dialogs.spec.ts";

  beforeAll(async () => {
    const scopedCmd = commandsFor(TS_GLOB, [scopedRuleFile]).find((c) => c.includes("eslint"));
    const scopedArgs = scopedCmd
      .replace(/^pnpm --dir \S+ exec eslint --fix\s*/, "")
      .replace(/"[^"]*\.tsx?"/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((a) => a.replace(/^"|"$/g, ""));

    const suppressionsCmd = commandsFor(TS_GLOB, [suppressionsFile]).find((c) =>
      c.includes("eslint")
    );
    const suppressionsMatch = suppressionsCmd?.match(/^pnpm --dir (\S+) exec eslint (.+)$/);
    if (!suppressionsMatch) {
      suppressionsLintError = new Error(`unexpected eslint command: ${suppressionsCmd}`);
      return;
    }
    const pkgDir = resolve(ROOT, suppressionsMatch[1]);
    const suppressionsArgs = (suppressionsMatch[2].match(/"[^"]*"|\S+/g) ?? []).map((token) =>
      token.replace(/^"|"$/g, "")
    );

    const [printedResult, suppressionsResult] = await Promise.all([
      execFileAsync(
        resolve(ROOT, "node_modules/.bin/eslint"),
        [...scopedArgs, "--print-config", abs(scopedRuleFile)],
        { cwd: ROOT, encoding: "utf8" }
      ),
      execFileAsync(resolveWorkspaceBin("eslint", pkgDir), suppressionsArgs, {
        cwd: pkgDir,
        encoding: "utf8",
      }).then(
        () => null,
        (err) => err
      ),
    ]);
    printedRuleConfig = JSON.parse(printedResult.stdout);
    suppressionsLintError = suppressionsResult;
  }, 60_000);

  it("lets a package's own file-scoped rules apply at commit time", () => {
    // lint-staged runs from the repo root. With `--config <pkg>/eslint.config.js`
    // ESLint resolves that config's `files` globs against the cwd, so a
    // package-relative glob like `src/**` matched nothing, the rule was off,
    // and `eslint --fix` deleted its disable comments as unused (PR #6724).
    const rule = printedRuleConfig.rules["mbe-local/no-literal-ui-strings"];
    expect(rule?.[0] ?? rule).toBe(2);
  });

  it("respects a package's own eslint-suppressions.json baseline at commit time", () => {
    // Regression: lint-staged always runs from the repo root, but ESLint 10's
    // suppressions feature resolves `eslint-suppressions.json` relative to
    // its OWN cwd, with no override for reading (only `--suppressions-location`
    // for where `--suppress-all`/`--prune-suppressions` would write). Running
    // `eslint --fix <absolute path>` with the repo root as cwd therefore never
    // finds apps/hospitality's suppressions file, so its ~59 already-accepted
    // playwright/* violations surface as fresh errors on every commit that
    // touches the file — even one that never goes near those lines, exactly
    // as CI's own `pnpm turbo run lint` (cwd = the package dir) does not.
    const eslintCmd = commandsFor(TS_GLOB, [suppressionsFile]).find((c) => c.includes("eslint"));
    expect(eslintCmd).toBe(
      'pnpm --dir apps/hospitality exec eslint --fix "e2e/timeline-phone-dialogs.spec.ts"'
    );
    expect(suppressionsLintError).toBeNull();
  });

  it("covers the non-ts file types ESLint never sees", () => {
    for (const file of ["docs/readme.md", ".github/workflows/ci.yml"]) {
      expect(joined(OTHER_GLOB, [file])).toContain("prettier");
    }
  });

  it("keeps the globs disjoint, so eslint and prettier never race a file", () => {
    // Separate globs run concurrently in lint-staged; an overlapping pair
    // would let `eslint --fix` and `prettier --write` write the same path at
    // the same time. Commands chained within one glob run in order instead.
    const tsExtensions = TS_GLOB.match(/\{([^}]*)\}/)[1].split(",");
    const otherExtensions = OTHER_GLOB.match(/\{([^}]*)\}/)[1].split(",");
    expect(tsExtensions.filter((e) => otherExtensions.includes(e))).toEqual([]);
    // .mjs has its own eslint+prettier entry; neither brace glob may also
    // match it, or two concurrent commands would write the same file.
    expect(tsExtensions).not.toContain("mjs");
    expect(otherExtensions).not.toContain("mjs");
  });

  it("passes the resolved prettier config explicitly", () => {
    expect(joined(OTHER_GLOB, ["docs/readme.md"])).toContain("--config .prettierrc.js");
  });
});

describe("lint-staged routes staged .mjs through ESLint (scripts/ lint gate)", () => {
  it("has a dedicated .mjs entry", () => {
    expect(Object.keys(config)).toContain(MJS_GLOB);
  });

  it("lints, not just formats, a staged repo script", () => {
    expect(joined(MJS_GLOB, ["scripts/collect-pr-metrics.mjs"])).toContain("eslint --fix");
  });

  it("runs eslint before prettier so formatting is what lands", () => {
    const text = joined(MJS_GLOB, ["scripts/collect-pr-metrics.mjs"]);
    expect(text.indexOf("eslint --fix")).toBeLessThan(text.indexOf("prettier"));
  });

  it("lints .mjs files outside apps/packages/services/tools too", () => {
    // scripts/ is not one of groupByPackage's four dirs; the .mjs entry must
    // not inherit that filter or the gate misses its primary target.
    expect(joined(MJS_GLOB, [".claude/hooks/hook-input.mjs"])).toContain("eslint --fix");
  });

  it("emits nothing when only generated files are staged", () => {
    // ESLint 10's `ignores` array does not apply to explicitly-passed paths,
    // so generated files must be filtered before the command is built.
    expect(commandsFor(MJS_GLOB, ["services/users/src/generated/helper.mjs"])).toEqual([]);
  });
});

describe("lint-staged holds staged stylesheets to stylelint.config.js (ADR-090)", () => {
  it("lints a source stylesheet, then formats it", () => {
    const text = joined(CSS_GLOB, ["apps/marketing/src/global.css"]);
    expect(text).toContain("stylelint --allow-empty-input");
    expect(text.indexOf("stylelint")).toBeLessThan(text.indexOf("prettier"));
  });

  it("only formats a stylesheet outside a package's src", () => {
    const commands = commandsFor(CSS_GLOB, ["apps/marketing/e2e/noise-floor-perturbation.css"]);
    expect(commands.map((command) => command.split(" ")[0])).toEqual(["prettier"]);
  });

  it("leaves css to that glob alone, so two writers never race", () => {
    expect(OTHER_GLOB).not.toMatch(/[{,]css[,}]/);
  });
});
