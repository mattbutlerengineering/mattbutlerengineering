import path from "node:path";
import { isGeneratedDirPath } from "./scripts/lib/generated-files.mjs";

const TOP_DIRS = ["apps", "packages", "services", "tools"];

function groupByPackage(files) {
  const groups = new Map();
  for (const file of files) {
    const rel = path.relative(process.cwd(), file);
    const parts = rel.split(path.sep);
    if (parts.length >= 2 && TOP_DIRS.includes(parts[0])) {
      const pkgDir = path.join(parts[0], parts[1]);
      if (!groups.has(pkgDir)) groups.set(pkgDir, []);
      groups.get(pkgDir).push(file);
    }
  }
  return groups;
}

const quote = (files) => files.map((f) => `"${f}"`).join(" ");

/**
 * `prettier --write` over the given files.
 *
 * `.prettierignore` is honoured even for explicitly-passed paths (verified:
 * a file matched by an ignore entry is left untouched by `--write` and
 * passes `--check`), so the generated artifacts that file protects from a
 * `pnpm regen` ping-pong stay out of scope here for free.
 */
const prettierWrite = (files) => `prettier --config .prettierrc.js --write ${quote(files)}`;

// Everything Prettier owns that ESLint does not also touch. Kept disjoint
// from the `{ts,tsx}` and `mjs` globs below on purpose: lint-staged runs
// separate globs concurrently, so an overlapping glob would let `eslint --fix`
// and `prettier --write` write the same file at the same time. Within one
// glob, commands run in order, which is why the other entries chain them.
const PRETTIER_ONLY_GLOB = "**/*.{js,jsx,cjs,json,scss,less,html,md,yml,yaml,graphql}";

/** The stylesheets `stylelint.config.js` governs (ADR-090), the same set `pnpm lint:css` checks. */
const isStyleSource = (file) =>
  /^(?:apps|packages)\/[^/]+\/src\//.test(
    path.relative(process.cwd(), file).split(path.sep).join("/")
  );

export default {
  "**/*.{ts,tsx}": (files) => {
    const filtered = files.filter((f) => !isGeneratedDirPath(f));
    if (filtered.length === 0) return [];
    const groups = groupByPackage(filtered);
    const commands = [];
    // No `--config`: lint-staged runs from the repo root, and an explicit
    // config resolves its `files` globs against the cwd, which silently turned
    // off every package-relative rule (e.g. `src/**`) and let `--fix` strip
    // their disable comments. ESLint 10 finds each file's nearest config itself.
    //
    // `pnpm --dir <pkgDir> exec` so ESLint's own cwd is the package, not the
    // repo root: its suppressions feature (eslint-suppressions.json, e.g.
    // apps/hospitality's) resolves that file relative to cwd with no override
    // for reading, so running from root always missed it and reported every
    // already-accepted violation as fresh on any commit touching the file.
    for (const [pkgDir, pkgFiles] of groups.entries()) {
      const relFiles = pkgFiles.map((f) => path.relative(pkgDir, f));
      commands.push(`pnpm --dir ${pkgDir} exec eslint --fix ${quote(relFiles)}`);
    }
    // Every staged ts/tsx file, not just the ones `groupByPackage` matched.
    // That grouping only recognises apps/packages/services/tools, so the
    // tracked .ts files outside those (infrastructure/pulumi/**,
    // tests/smoke/**, vitest.config.ts) produced ZERO commands: the glob
    // matched, lint-staged reported "1 file", and nothing ran on it.
    commands.push(prettierWrite(filtered));
    return commands;
  },

  // .mjs is repo automation (scripts/**, .claude/hooks/**) that mostly lives
  // outside the four dirs `groupByPackage` recognises, so no per-package
  // grouping: ESLint 10 resolves the nearest eslint.config.js from each
  // file's own location. The `/generated/` filter stays mandatory — ESLint
  // 10's `ignores` array does not apply to explicitly-passed paths.
  "**/*.mjs": (files) => {
    const filtered = files.filter((f) => !isGeneratedDirPath(f));
    if (filtered.length === 0) return [];
    return [`eslint --fix ${quote(filtered)}`, prettierWrite(filtered)];
  },

  // Stylelint before Prettier, in one glob, so the two never touch a file at once.
  "**/*.css": (files) => {
    const sources = files.filter((f) => isStyleSource(f) && !isGeneratedDirPath(f));
    const lint = sources.length ? [`stylelint --allow-empty-input ${quote(sources)}`] : [];
    return [...lint, prettierWrite(files)];
  },

  [PRETTIER_ONLY_GLOB]: (files) => [prettierWrite(files)],
};
