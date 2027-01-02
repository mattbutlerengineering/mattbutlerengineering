#!/usr/bin/env node
/**
 * regen-manifest.mjs — Manifest of all committed generated artifacts.
 *
 * Each entry describes one "artifact family":
 *   - id:        short machine-readable key
 *   - label:     human description used in output messages
 *   - command:   the shell command (run from repo root) that regenerates the artifact
 *   - outputs:   file paths (relative to repo root) checked by `git diff --quiet` to detect staleness
 *   - changedBy: OPTIONAL. `(path: string) => {command, outputs} | null`. Declares
 *                which single-file edits make this family stale, and how to
 *                regenerate just the affected slice (see familiesForChangedFile
 *                below). Families that don't participate in per-file
 *                change-detection (e.g. rialto-registry today) simply omit it.
 *
 * Usage:
 *   node scripts/regen-manifest.mjs                       # regenerate all families
 *   node scripts/regen-manifest.mjs --families-for <path> [--hook-mode stage|warn]
 *                                                          # print JSON: families a single edit affects
 *   node scripts/regen-manifest.mjs --paths               # print every committed artifact path, one per line
 *
 * Staleness checking lives in regen.mjs (`pnpm regen --check`) — the one --check.
 *
 * Adding a 6th family:
 *   Append one more object to the FAMILIES array below following the same shape.
 *   No other code changes required. If the family should also react to a
 *   single file edit (e.g. a PostToolUse hook), give it a `changedBy(path)`
 *   function — familiesForChangedFile() is generic over whatever families it's
 *   given, so hooks that already call it (regen-dep-graph.sh)
 *   pick up the new family with ZERO hook edits.
 *
 * @module regen-manifest
 */

import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTER_FILES } from "./ui-quality/routes.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run a command from the repo root without invoking a shell.
 *  Accepts a string (split on whitespace) or a [file, ...args] array.
 *  For --check mode pass { silent: true } to suppress stdio. */
function run(cmd, { silent = false } = {}) {
  const [file, ...args] = Array.isArray(cmd) ? cmd : cmd.split(/\s+/);
  execFileSync(file, args, {
    cwd: ROOT,
    stdio: silent ? "pipe" : "inherit",
    env: { ...process.env, FORCE_COLOR: "0" },
  });
}

// ---------------------------------------------------------------------------
// Manifest — add new families here
// ---------------------------------------------------------------------------

/** @type {Array<{id: string, label: string, command: string, outputs: string[], changedBy?: (path: string) => {command: string, outputs: string[]} | null, affects?: (path: string) => boolean}>} */
export const FAMILIES = [
  {
    id: "rialto-registry",
    label: "packages/rialto/registry.json",
    command: "pnpm --filter @mattbutlerengineering/rialto build:registry",
    outputs: ["packages/rialto/registry.json"],
    affects(path) {
      return (
        !isRegenExcluded(path) &&
        (path.startsWith("packages/rialto/src/") ||
          path.startsWith("packages/rialto/scripts/") ||
          path === "packages/rialto/package.json")
      );
    },
  },
  {
    id: "rialto-catalog-schemas",
    label: "packages/rialto-catalog/src/generated-schemas.ts",
    command: "pnpm --filter @mbe/rialto-catalog generate",
    outputs: [
      "packages/rialto-catalog/src/generated-schemas.ts",
      "packages/rialto-catalog/src/generated-catalog.ts",
    ],
    affects(path) {
      if (isRegenExcluded(path)) return false;
      if (
        path === "packages/rialto-catalog/src/generated-schemas.ts" ||
        path === "packages/rialto-catalog/src/generated-catalog.ts"
      ) {
        return false;
      }
      return (
        path.startsWith("packages/rialto/src/") ||
        path.startsWith("packages/rialto/scripts/") ||
        path === "packages/rialto/registry.json" ||
        path.startsWith("packages/rialto-catalog/src/") ||
        path.startsWith("packages/rialto-catalog/scripts/")
      );
    },
  },
  {
    id: "rialto-color-tokens",
    label: "packages/rialto colors.css + figma-tokens.json",
    command: "pnpm --filter @mattbutlerengineering/rialto generate:tokens",
    outputs: ["packages/rialto/src/tokens/colors.css", "packages/rialto/figma-tokens.json"],
    // Hook-scoped regen (PostToolUse): a token-source edit regenerates just
    // this family, mirroring the dep-graph ergonomics.
    changedBy(path) {
      return /(^|\/)packages\/rialto\/(src\/tokens\/colors(\.dark|\.surfaces|\.identity)?\.json|scripts\/(generate-colors-css|generate-figma-tokens)\.ts|scripts\/lib\/color-tokens\.ts)$/.test(
        path
      )
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return Boolean(this.changedBy(path)) || RIALTO_FIGMA_TOKEN_INPUTS.has(path);
    },
  },
  {
    id: "dep-graph-md",
    label: "docs/architecture/dependency-graph.md",
    command: "pnpm graph",
    outputs: ["docs/architecture/dependency-graph.md"],
    changedBy(path) {
      return isDependencyManifestChange(path)
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return isDependencyManifestChange(path) || isDepGraphScriptInput(path);
    },
  },
  {
    id: "dep-graph-json",
    label: "infrastructure/worker/dep-graph.json",
    command: "pnpm generate:dep-graph",
    outputs: ["infrastructure/worker/dep-graph.json"],
    changedBy(path) {
      return isDependencyManifestChange(path)
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return isDependencyManifestChange(path) || isDepGraphScriptInput(path);
    },
  },
  {
    id: "marketing-sitemap",
    label: "apps/marketing/public/sitemap.xml (derived from the route inventory)",
    command: "node scripts/generate-sitemap.mjs",
    outputs: ["apps/marketing/public/sitemap.xml"],
    // Same inputs as the route inventory, plus the shared derivePath module
    // and the shipped-features snapshot (one sitemap URL per story).
    // Page content files also move lastmod (#15759).
    changedBy(path) {
      return ROUTER_FILES.some((file) => path === file || path.endsWith(`/${file}`)) ||
        path.endsWith("scripts/ui-quality/derive-path.mjs") ||
        path === "apps/marketing/src/data/shipped-features.json" ||
        isDesignDoc(path) ||
        isSitemapLastmodSource(path)
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return (
        Boolean(this.changedBy(path)) ||
        path === "scripts/generate-sitemap.mjs" ||
        path === "scripts/ui-quality/routes.mjs"
      );
    },
  },
  {
    id: "shipped-edge-slugs",
    label:
      "infrastructure/worker/shipped-slugs.generated.js (story slugs the edge router serves as 200)",
    command: "node scripts/generate-shipped-slugs.mjs",
    outputs: ["infrastructure/worker/shipped-slugs.generated.js"],
    changedBy(path) {
      return path === "apps/marketing/src/data/shipped-features.json" ||
        path === "scripts/generate-shipped-slugs.mjs"
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
  },
  {
    id: "design-edge-slugs",
    label:
      "infrastructure/worker/design-slugs.generated.js (design names the edge router serves as 200)",
    command: "node scripts/design-docs.mjs generate",
    outputs: ["infrastructure/worker/design-slugs.generated.js"],
    changedBy(path) {
      return isDesignDoc(path) || path === "scripts/design-docs.mjs"
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
  },
  {
    id: "rialto-edge-routes",
    label: "infrastructure/worker/rialto-routes.generated.js (derived from the route inventory)",
    command: "node scripts/generate-rialto-routes.mjs",
    outputs: ["infrastructure/worker/rialto-routes.generated.js"],
    changedBy(path) {
      return ROUTER_FILES.some((file) => path === file || path.endsWith(`/${file}`)) ||
        path.endsWith("scripts/ui-quality/derive-path.mjs") ||
        path === "scripts/generate-rialto-routes.mjs"
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return (
        Boolean(this.changedBy(path)) ||
        path === "scripts/ui-quality/routes.mjs" ||
        (path.startsWith("apps/rialto-web/src/pages/") && path.endsWith("Page.tsx"))
      );
    },
  },
  {
    id: "ui-quality-ledger",
    label: "metrics/ui-quality-ledger.jsonl (route inventory identity columns)",
    command: "node scripts/ui-quality/ledger.mjs generate",
    outputs: ["metrics/ui-quality-ledger.jsonl"],
    // Only the four files the route inventory parses can change a route
    // template; page modules change `last_changed_at`, which `refresh` owns.
    changedBy(path) {
      return ROUTER_FILES.some((file) => path === file || path.endsWith(`/${file}`))
        ? { command: this.command, outputs: this.outputs }
        : null;
    },
    affects(path) {
      return (
        Boolean(this.changedBy(path)) ||
        path === "scripts/ui-quality/routes.mjs" ||
        path === "scripts/ui-quality/derive-path.mjs" ||
        path === "scripts/ui-quality/ledger.mjs" ||
        (path.startsWith("apps/rialto-web/src/pages/") && path.endsWith("Page.tsx"))
      );
    },
  },
  {
    id: "cursorrules",
    label: ".cursorrules (generated from the root AGENTS.md by `mbe sync-rules`)",
    // tsx via `start`, so no CLI dist is needed (and `pnpm exec mbe` is never linked).
    command: "pnpm --filter @mbe/cli start sync-rules",
    outputs: [".cursorrules"],
    // Pure function of one file; only the repo-root AGENTS.md is read.
    changedBy(path) {
      return path === "AGENTS.md" ? { command: this.command, outputs: this.outputs } : null;
    },
    affects(path) {
      return Boolean(this.changedBy(path)) || path === "tools/cli/src/commands/sync-rules.ts";
    },
  },
];

// ---------------------------------------------------------------------------
// Regen-gating: source paths that trigger regen vs. --check fast path
// ---------------------------------------------------------------------------

/**
 * Narrow source roots that feed committed generated artifacts directly.
 * Exact per-family matching lives in `affectedFamilies()` below so unrelated
 * changes in apps/, services/, packages/, tools/, or infrastructure/ never pay
 * for a full CLI build + 10-family regen.
 */
export const REGEN_SOURCE_PREFIXES = [
  "packages/rialto/",
  "packages/rialto-catalog/",
  "pnpm-workspace.yaml",
  "AGENTS.md",
];

/**
 * Exclusion patterns: paths that match a REGEN_SOURCE_PREFIX but should NOT
 * trigger full regen.
 */
export const REGEN_SOURCE_EXCLUDES = [
  /\.test\.[cm]?[jt]sx?$/,
  /\.spec\.[cm]?[jt]sx?$/,
  /\/dist\//,
  /\/generated\//,
  /\/node_modules\//,
  /vitest\.config\.[cm]?[jt]sx?$/,
];

// ---------------------------------------------------------------------------
// Committed generated-artifact paths
// ---------------------------------------------------------------------------

/** Written by `pnpm --filter rialto exports`, a pre-regen step (not a FAMILY). */
const EXTRA_STAGED_PATHS = ["packages/rialto/package.json"];

/** Every committed generated-artifact path, deduplicated, in manifest order. */
export function artifactPaths() {
  return [...new Set([...FAMILIES.flatMap((f) => f.outputs), ...EXTRA_STAGED_PATHS])];
}

// ---------------------------------------------------------------------------
// familiesForChangedFile — single-file change detection (issue #2968)
//
// PostToolUse hooks (regen-dep-graph.sh) call this via
// `--families-for <path>` instead of re-encoding output paths, commands, or
// package-ownership rules in bash. All matching logic lives here, next to
// the families it describes — the manifest is the single owner.
// ---------------------------------------------------------------------------

const DEP_MANIFEST_RE = /(^|\/)(package\.json|pnpm-workspace\.yaml|pnpm-lock\.yaml)$/;
const DEP_GRAPH_EXCLUDED_DIRS = new Set(["node_modules", "__tests__", "generated"]);
/** Non-color token sources read directly by packages/rialto/scripts/generate-figma-tokens.ts. */
const RIALTO_FIGMA_TOKEN_INPUTS = new Set([
  "packages/rialto/src/tokens/typography.json",
  "packages/rialto/src/tokens/spacing.json",
  "packages/rialto/src/tokens/radius.css",
  "packages/rialto/src/tokens/shadows.css",
  "packages/rialto/src/providers/vibes.ts",
]);

/** True when `path` matches a REGEN_SOURCE_EXCLUDES pattern (test/dist/generated/etc). */
function isRegenExcluded(path) {
  return REGEN_SOURCE_EXCLUDES.some((re) => re.test(path));
}

/** True when `path` is a dependency manifest that can change the dep graph. */
/** A published readable design (#13964); the folder's README is not one. */
function isSitemapLastmodSource(path) {
  return (
    path === "apps/marketing/index.html" ||
    path === "apps/hospitality/index.html" ||
    path === "apps/gen/src/pages/PlaygroundPage.tsx" ||
    path.startsWith("apps/marketing/src/pages/") ||
    path.startsWith("apps/marketing/src/data/case-studies/") ||
    path.startsWith("apps/rialto-web/src/pages/")
  );
}

function isDesignDoc(path) {
  return (
    path.startsWith("apps/marketing/src/content/designs/") &&
    path.endsWith(".md") &&
    !path.endsWith("/README.md")
  );
}

function isDependencyManifestChange(path) {
  return DEP_MANIFEST_RE.test(path) && !isRegenExcluded(path);
}

/** Matches .js and .mjs files anywhere under scripts/ (plus zone-vocabulary.mjs), excluding node_modules, __tests__, and generated dirs. */
function isDepGraphScriptInput(path) {
  if (path === "scripts/zone-vocabulary.mjs") return true;
  if (!path.startsWith("scripts/") || !/\.(?:js|mjs)$/.test(path)) return false;
  return !path
    .split("/")
    .slice(1, -1)
    .some((dir) => DEP_GRAPH_EXCLUDED_DIRS.has(dir));
}

/**
 * Given a file path (relative to repo root) that just changed, returns the
 * generated-artifact families it makes stale — each already resolved to the
 * concrete command + outputs a hook should act on. Returns [] for files that
 * don't feed any generator.
 *
 * Pure and generic: it only ever calls each family's own `changedBy(path)` —
 * it has no per-family knowledge itself, so a family that declares
 * `changedBy` is picked up automatically with zero edits to this function or
 * to any hook that calls it. The `families` param defaults to the real
 * manifest but lets tests prove that extensibility without mutating it.
 *
 * @param {string} path - repo-root-relative path of the changed file.
 * @param {Array<{id: string, label: string, changedBy?: (path: string) => {command: string, outputs: string[]} | null}>} [families]
 * @returns {Array<{id: string, label: string, command: string, outputs: string[]}>}
 */
/** Editing the regen machinery itself invalidates every family. */
const REGEN_META_FILES = new Set(["scripts/regen.mjs", "scripts/regen-manifest.mjs"]);

/**
 * Returns the subset of manifest families whose inputs (or committed outputs,
 * so hand-edited generated files are caught) intersect `changedFiles`,
 * preserving manifest order and deduplicating by family id.
 *
 * @param {readonly string[]} changedFiles
 * @param {typeof FAMILIES} [families]
 */
export function affectedFamilies(changedFiles, families = FAMILIES) {
  if (!changedFiles || changedFiles.length === 0) return [];
  if (changedFiles.some((file) => REGEN_META_FILES.has(file))) {
    return [...families];
  }
  const matched = [];
  for (const family of families) {
    const outputSet = new Set(family.outputs ?? []);
    const predicate =
      typeof family.affects === "function"
        ? (p) => family.affects(p)
        : typeof family.changedBy === "function"
          ? (p) => Boolean(family.changedBy(p))
          : null;
    if (changedFiles.some((file) => outputSet.has(file) || (predicate ? predicate(file) : false))) {
      matched.push(family);
    }
  }
  return matched;
}

export function familiesForChangedFile(path, families = FAMILIES, hookMode = null) {
  const matches = [];
  for (const family of families) {
    if (typeof family.changedBy !== "function") continue;
    if (hookMode && (family.hookMode ?? "stage") !== hookMode) continue;
    const scoped = family.changedBy(path);
    if (scoped) {
      matches.push({
        id: family.id,
        label: family.label,
        command: scoped.command,
        outputs: scoped.outputs,
      });
    }
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv;
  const flagValue = (flag) => {
    const idx = argv.indexOf(flag);
    return idx === -1 ? undefined : argv[idx + 1];
  };

  if (argv.includes("--paths")) {
    console.log(artifactPaths().join("\n"));
  } else if (argv.includes("--families-for")) {
    // Shell-consumable mode for hooks: print the JSON array of families a
    // single changed file affects, so bash never has to know a family's
    // output paths or regen command — see regen-dep-graph.sh.
    const changedPath = flagValue("--families-for");
    const hookMode = flagValue("--hook-mode") ?? null;
    if (
      !changedPath ||
      changedPath.startsWith("--") ||
      ![null, "stage", "warn"].includes(hookMode)
    ) {
      console.error("Usage: regen-manifest.mjs --families-for <path> [--hook-mode stage|warn]");
      process.exit(1);
    }
    console.log(JSON.stringify(familiesForChangedFile(changedPath, FAMILIES, hookMode)));
  } else {
    // Delegate to regen.mjs, which owns regeneration and the one `--check`.
    run(["node", resolve(__dirname, "regen.mjs"), ...argv.slice(2)]);
  }
}
