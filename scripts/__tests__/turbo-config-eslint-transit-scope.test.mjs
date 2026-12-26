import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const SELF = "scripts/__tests__/turbo-config-eslint-transit-scope.test.mjs";

const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));

/**
 * `@mbe/config`'s ESLint presets must not invalidate every package's
 * `typecheck`.
 *
 * Measured on PR #13965 (run 51892423668): a diff whose only shared-package
 * change was `packages/config/eslint/local-rules.js` + `react.js` made
 * `Static Checks` execute 58 of 62 `lint`+`typecheck` tasks (4 cached, 6m3s)
 * against that job's 2.3 min median. `lint` SHOULD re-run everywhere — the
 * presets enable type-aware rules — but `tsc --noEmit` cannot read an ESLint
 * config at all. Both tasks missed because each declares
 * `dependsOn: ["transit", "db:generate"]` and `@mbe/config`'s `transit` takes
 * `$TURBO_DEFAULT$`, i.e. every file in the package, `eslint/` included.
 * (`build`, `test` and `test:coverage` are NOT affected: they depend on
 * `^build` and `db:generate`, never on `transit`.)
 *
 * `packages/config/turbo.json` drops exactly the preset files from that one
 * package's `transit` inputs. The safety property pinned below: a file is
 * dropped from `transit` ONLY if every `lint` task's own inputs already
 * invalidate on it, so no lint verdict stops seeing a change it sees today.
 */
describe("@mbe/config transit scope (#10009)", () => {
  const pkgTurbo = readJson("packages/config/turbo.json");
  const rootTurbo = readJson("turbo.json");
  const transitInputs = pkgTurbo.tasks?.transit?.inputs ?? [];

  /** Negated `transit` globs, as package-relative paths: `!eslint/*.js` -> `eslint/*.js`. */
  const excluded = transitInputs
    .filter((i) => typeof i === "string" && i.startsWith("!"))
    .map((i) => i.slice(1))
    .filter((g) => !g.startsWith("**/*.md"));

  /** Every `lint` input declaration in the repo: root plus each package override. */
  const lintInputDeclarations = () => {
    const files = execFileSync(
      "git",
      ["ls-files", "turbo.json", "*/turbo.json", "*/*/turbo.json"],
      {
        cwd: ROOT,
        encoding: "utf8",
      }
    )
      .split("\n")
      .filter(Boolean);

    const rootLint = readJson("turbo.json").tasks.lint.inputs;

    return (
      files
        .map((f) => ({ file: f, inputs: readJson(f).tasks?.lint?.inputs }))
        .filter((d) => Array.isArray(d.inputs))
        // `$TURBO_EXTENDS$` inherits the root list; resolve it so an override
        // that only appends is checked against what it actually ends up with.
        .map((d) => ({
          file: d.file,
          inputs: d.inputs.flatMap((i) => (i === "$TURBO_EXTENDS$" ? rootLint : [i])),
        }))
    );
  };

  /**
   * Glob -> RegExp, with `*` stopping at a `/` and `**` crossing it. Without a
   * working `**` case a blanket `!eslint/**` reads as matching nothing, and
   * the exclusion check below would pass while a nested preset was dropped
   * from every lint input — the exact regression this file exists to catch.
   */
  const globToRegExp = (glob) => {
    const esc = (seg) => seg.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
    const segs = glob.split("/");
    let out = "";
    segs.forEach((seg, i) => {
      if (seg === "**") {
        out += i === 0 ? "(?:.*/)?" : "(?:/.*)?";
        return;
      }
      const needsSeparator = i > 0 && segs[i - 1] !== "**";
      out += (needsSeparator ? "/" : "") + esc(seg);
    });
    return new RegExp(`^${out}$`);
  };

  /** Does one `$TURBO_ROOT$`-anchored lint glob invalidate on `repoPath`? */
  const lintGlobMatches = (glob, repoPath) => {
    if (typeof glob !== "string" || !glob.startsWith("$TURBO_ROOT$/")) return false;
    return globToRegExp(glob.replace("$TURBO_ROOT$/", "")).test(repoPath);
  };

  it("extends the root config instead of replacing it", () => {
    expect(pkgTurbo.extends).toEqual(["//"]);
  });

  it("reproduces the root transit definition it overrides", () => {
    // Turbo merges a package task config key by key, so `inputs` replaces the
    // root list outright: anything the root declares must be restated here or
    // it is silently dropped.
    expect(pkgTurbo.tasks.transit.dependsOn).toEqual(rootTurbo.tasks.transit.dependsOn);
    for (const input of rootTurbo.tasks.transit.inputs) {
      expect(transitInputs, `root transit input ${input} is missing from the override`).toContain(
        input
      );
    }
    expect(excluded.length, "the override drops nothing, so it buys nothing").toBeGreaterThan(0);
  });

  it("drops a preset from transit only where every lint task still sees it", () => {
    const declarations = lintInputDeclarations();
    expect(declarations.length).toBeGreaterThan(0);

    // Recursive on purpose: a nested `eslint/rules/foo.js` is the shape a
    // blanket `!eslint/**` would drop while the non-recursive root lint glob
    // `packages/config/eslint/*.js` keeps ignoring it.
    const walk = (rel) =>
      readdirSync(resolve(ROOT, rel), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(posix.join(rel, e.name)) : [posix.join(rel, e.name)]
      );
    const presetFiles = walk("packages/config/eslint");
    expect(presetFiles.length).toBeGreaterThan(0);

    for (const repoPath of presetFiles) {
      const pkgRelative = repoPath.replace("packages/config/", "");
      const isExcluded = excluded.some((glob) => globToRegExp(glob).test(pkgRelative));
      if (!isExcluded) continue;

      for (const { file, inputs } of declarations) {
        expect(
          inputs.some((glob) => lintGlobMatches(glob, repoPath)),
          `${repoPath} is excluded from @mbe/config's transit inputs but matches no lint input in ` +
            `${file}, so changing it would leave that package's lint cached`
        ).toBe(true);
      }
    }
  });

  it("is only ever imported from eslint config files, never from typechecked source", () => {
    // Match import/require forms, not the bare string, so this file's own prose
    // and the pathspec below do not count as importers. Relative paths are
    // covered too: `../../config/eslint/base.js` is as much an importer as the
    // package specifier.
    const hits = execFileSync(
      "git",
      [
        "grep",
        "-lE",
        // POSIX class, not \s: Apple git's -E does not support \s.
        "(from|require\\(|import\\()[[:space:]]*[\"'][^\"']*config/eslint/",
        "--",
        ":!packages/config",
        `:!${SELF}`,
        "*.ts",
        "*.tsx",
        "*.js",
        "*.jsx",
        "*.mjs",
        "*.cjs",
      ],
      { cwd: ROOT, encoding: "utf8" }
    )
      .split("\n")
      .filter(Boolean);

    expect(hits.length, "found no importer at all — the pattern has rotted").toBeGreaterThan(0);

    /** The nearest workspace manifest above `file`, and whether it typechecks. */
    const isTypechecked = (file) => {
      let dir = posix.dirname(file);
      for (;;) {
        try {
          const manifest = readJson(posix.join(dir, "package.json"));
          return Boolean(manifest.scripts?.typecheck);
        } catch {
          if (dir === "." || dir === "/") return true; // unknown owner: fail closed
          dir = posix.dirname(dir);
        }
      }
    };

    // An `eslint.config.js` is never in a tsconfig's `include`. Anything else
    // is only safe while the package that owns it runs no `typecheck` at all.
    const offenders = hits.filter(
      (f) => !/(^|\/)eslint\.config\.(js|mjs|cjs)$/.test(f) && isTypechecked(f)
    );
    expect(
      offenders,
      "a typechecked file imports @mbe/config/eslint/*, so the presets can no longer be " +
        "dropped from @mbe/config's transit inputs"
    ).toEqual([]);
  });
});
