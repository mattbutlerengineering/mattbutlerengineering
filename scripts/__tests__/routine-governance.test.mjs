import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "../routines/run.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const stems = (dir, ext) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length));

// Prompt files for routines retired from the trigger list (no liveness to watch).
const PROMPT_ONLY = new Set(["mbe-prune"]);
const ALLOWED_MODEL_ALIASES = new Set(["haiku", "sonnet", "opus"]);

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
});
