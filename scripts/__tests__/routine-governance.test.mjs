import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const stems = (dir, ext) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length));

// Prompt files for routines retired from the trigger list (no liveness to watch).
const PROMPT_ONLY = new Set(["mbe-prune"]);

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
});
