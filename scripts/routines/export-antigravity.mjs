#!/usr/bin/env node
/**
 * export-antigravity.mjs: emit copy-paste Antigravity Web Cloud Automation specs
 * for the active `mbe-*` routines in `docs/routines/`.
 *
 *   node scripts/routines/export-antigravity.mjs [--profile daily|all]
 *                                                [--only name1,name2]
 *                                                [--exclude name1,name2]
 *                                                [--format markdown|json]
 *                                                [--repo-root /path/to/repo]
 *
 * @module routines/export-antigravity
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStub, parseFrontmatter, tierFor } from "./run.mjs";
import { selectRoutines } from "./install-launchd.mjs";

const PROFILES = ["daily", "all"];
const FORMATS = ["markdown", "json"];
const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const MODEL_LABELS = {
  standard: "Gemini 4 Neon (Medium)",
  deep: "Gemini 4 Neon (High)",
};

/** Pure: parse CLI arguments for export-antigravity.mjs. */
export function parseExportArgs(argv) {
  const opts = {
    profile: "daily",
    format: "markdown",
    only: undefined,
    exclude: undefined,
    repoRoot: DEFAULT_REPO_ROOT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--profile") opts.profile = argv[(i += 1)];
    else if (arg === "--format") opts.format = argv[(i += 1)];
    else if (arg === "--only") {
      opts.only = (argv[(i += 1)] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--exclude") {
      opts.exclude = (argv[(i += 1)] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--repo-root") opts.repoRoot = resolve(argv[(i += 1)]);
    else throw new Error(`unknown option ${arg}`);
  }
  if (!PROFILES.includes(opts.profile)) {
    throw new Error(`unknown profile ${opts.profile}; expected one of ${PROFILES.join(", ")}`);
  }
  if (!FORMATS.includes(opts.format)) {
    throw new Error(`unknown format ${opts.format}; expected one of ${FORMATS.join(", ")}`);
  }
  return opts;
}

/** Pure: map a routine tier (`standard`|`deep`) to its Antigravity model label. */
export function modelLabelForTier(tier, env = process.env) {
  const key = tier === "deep" ? "ROUTINE_MODEL_AGY_DEEP" : "ROUTINE_MODEL_AGY_STANDARD";
  return env[key] || MODEL_LABELS[tier] || MODEL_LABELS.standard;
}

/** Pure: build a Cloud Automation spec from a routine descriptor. */
export function buildAutomationSpec(routine, env = process.env) {
  const tier = tierFor(routine.model);
  const model = modelLabelForTier(tier, env);
  const stub = buildStub(routine.name);
  const slashPrompt = `/automation Create a scheduled automation named "${routine.name}" on cron "${routine.cron}" using model "${model}" with this exact prompt: ${stub}`;
  return {
    name: routine.name,
    tier,
    model,
    cron: routine.cron,
    cadence: routine.cadence,
    stub,
    slashPrompt,
  };
}

/** Load every `mbe-*.md` routine frontmatter descriptor from `docs/routines/`. */
export function loadExportableRoutines(repoRoot = DEFAULT_REPO_ROOT) {
  const dir = join(repoRoot, "docs", "routines");
  return readdirSync(dir)
    .filter((f) => /^mbe-.*\.md$/.test(f))
    .sort()
    .map((file) => {
      const name = file.replace(/\.md$/, "");
      const fm = parseFrontmatter(readFileSync(join(dir, file), "utf8"));
      return {
        name,
        cron: fm.cron,
        cadence: fm.cadence,
        model: fm.model,
        status: fm.status ?? "active",
      };
    });
}

/** Pure: render a ready-to-paste setup checklist, table, and `/automation` blocks. */
export function formatAutomationsMarkdown(specs, { profile = "daily" } = {}) {
  const lines = [
    `# Antigravity Cloud Automations (profile=${profile})`,
    "",
    "## One-time Remote Project setup",
    "",
    "1. Open https://antigravity.google and create a Remote Project connected to this GitHub repository via OAuth.",
    "2. Ensure `.agents/environment.json` is on `main` (runs `pnpm install --frozen-lockfile && pnpm build --filter @mbe/cli...`).",
    "3. Under **Project Settings > Environment > Network secrets**, add a GitHub PAT bound to `api.github.com` as a Bearer token (or configure `GH_TOKEN` in Environment variables) so `gh api` works headlessly.",
    "4. Open the **Automations** tab (or a Web chat inside that Remote Project) and paste each `/automation` block below.",
    "5. Once active, remove `paused` for those routines in `scripts/routine-manifest.mjs` and `scripts/routines/*.json` (reversing `#13088`) so `routine-liveness.yml` tracks them again.",
    "",
    "## Summary",
    "",
    "| Routine | Cadence | Cron | Model |",
    "| --- | --- | --- | --- |",
    ...specs.map((s) => `| \`${s.name}\` | ${s.cadence ?? "—"} | \`${s.cron}\` | ${s.model} |`),
    "",
    "## `/automation` prompts",
    "",
  ];

  for (const spec of specs) {
    lines.push(`### ${spec.name}`, "", "```text", spec.slashPrompt, "```", "");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function main() {
  const opts = parseExportArgs(process.argv.slice(2));
  const allRoutines = loadExportableRoutines(opts.repoRoot);
  const selected = selectRoutines(allRoutines, opts);
  const specs = selected.map((routine) => buildAutomationSpec(routine, process.env));

  if (opts.format === "json") {
    process.stdout.write(`${JSON.stringify(specs, null, 2)}\n`);
    return 0;
  }
  process.stdout.write(formatAutomationsMarkdown(specs, { profile: opts.profile }));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(`export-antigravity: ${err.message}`);
    process.exit(2);
  }
}
