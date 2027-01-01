import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "../routines/run.mjs";
import { parseCronToCalendarIntervals } from "../routines/install-launchd.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const stems = (dir, ext) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length));

// Prompt files for routines retired from the trigger list (no liveness to watch).
const PROMPT_ONLY = new Set(["mbe-prune"]);
const ALLOWED_MODEL_ALIASES = new Set(["haiku", "sonnet", "opus"]);

/**
 * Rows of a prompt file's own "Trigger | Cron | Trigger id" table, e.g.
 * `| `mbe-bug-hunt-00` | `2 * * * *` | `trig_014Ku…` |`. A routine fanned out
 * over several triggers documents them there; the frontmatter has to agree
 * (docs/scheduled-tasks.md § Prompt files: the block is self-identifying).
 */
const TRIGGER_ROW = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`(trig_[A-Za-z0-9]+)`\s*\|/;
const triggerTable = (md) =>
  md
    .split("\n")
    .map((line) => line.match(TRIGGER_ROW))
    .filter(Boolean)
    .map((m) => ({ name: m[1], cron: m[2], id: m[3] }));

/** `trigger_id`, `trigger_id_b`, … in key order — the `mbe-prune.md` convention. */
const series = (fm, base) =>
  Object.keys(fm)
    .filter((k) => k === base || k.startsWith(`${base}_`))
    .sort()
    .map((k) => fm[k]);

/** Sorted launchd fire times for a cron expression, as `install-launchd.mjs` computes them. */
const fires = (cronExpr) =>
  parseCronToCalendarIntervals(cronExpr)
    .map((i) => JSON.stringify(i))
    .sort();

describe("routine governance", () => {
  const fragments = stems("scripts/routines", ".json");
  const prompts = stems("docs/routines", ".md");

  it("every scripts/routines fragment has a docs/routines prompt file", () => {
    const missing = fragments.filter((n) => !prompts.includes(n));
    expect(missing, "add docs/routines/<name>.md").toEqual([]);
  });

  it("every mbe-* prompt file has a scripts/routines fragment or builtin entry", async () => {
    const { ROUTINE_MANIFEST } = await import("../routine-manifest.mjs");
    const names = new Set(ROUTINE_MANIFEST.map((e) => e.name));
    const missing = prompts.filter(
      (n) => n.startsWith("mbe-") && !PROMPT_ONLY.has(n) && !names.has(n)
    );
    expect(missing, "add scripts/routines/<name>.json").toEqual([]);
  });

  it("every active mbe-* prompt file uses an unversioned model tier alias (haiku|sonnet|opus)", () => {
    const offenders = [];
    for (const name of prompts) {
      if (!name.startsWith("mbe-")) continue;
      const fm = parseFrontmatter(readFileSync(join(root, "docs/routines", `${name}.md`), "utf8"));
      if (fm.status === "retired") continue;
      if (!ALLOWED_MODEL_ALIASES.has(fm.model)) {
        offenders.push(`${name}.md: ${fm.model}`);
      }
    }
    expect(
      offenders,
      "use an unversioned model alias (haiku|sonnet|opus) so routines track the newest release of their tier"
    ).toEqual([]);
  });
  it("every prompt file's frontmatter lists the same triggers as its own trigger table", () => {
    const offenders = [];
    const scanned = [];
    for (const name of prompts) {
      const md = readFileSync(join(root, "docs/routines", `${name}.md`), "utf8");
      const table = triggerTable(md);
      if (table.length === 0) {
        // A whole-table format change would otherwise pass vacuously.
        if (/^\|.*trig_/m.test(md))
          offenders.push(`${name}.md has trigger rows the row pattern missed`);
        continue;
      }
      scanned.push(name);
      const fm = parseFrontmatter(md);
      const ids = series(fm, "trigger_id");
      if (ids.join(",") !== table.map((r) => r.id).join(",")) {
        offenders.push(
          `${name}.md trigger ids: frontmatter ${ids.join(" ")} vs table ${table.map((r) => r.id).join(" ")}`
        );
      }
      // `install-launchd.mjs` and `export-antigravity.mjs` read `cron` alone, so
      // it has to fire exactly when the documented triggers do, not once.
      const want = [...new Set(table.flatMap((r) => fires(r.cron)))].sort();
      const got = [...new Set(series(fm, "cron").flatMap(fires))].sort();
      if (got.join(",") !== want.join(",")) {
        offenders.push(
          `${name}.md cron fires at ${got.join(" ")} but its triggers fire at ${want.join(" ")}`
        );
      }
    }
    expect(scanned, "mbe-bug-hunt.md documents four triggers in a table").toContain("mbe-bug-hunt");
    expect(
      offenders,
      "a fanned-out routine's frontmatter must name every live trigger, and its cron must fire for all of them"
    ).toEqual([]);
  });
});
