import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Pins the batched markdown-input probe in `turbo-task-inputs.test.mjs`: the 22
 * `MD_INPUT_PACKAGES` describes must read ONE unfiltered `turbo --dry-run=json`
 * snapshot, not one `--filter=<pkg>` dry-run per package.
 *
 * Measured 2026-12-16 on a 4-vCPU box: the 22 filtered spawns cost 1,796 ms
 * against 348 ms for the single unfiltered one, and the two forms resolved
 * byte-identical input sets for all 44 task ids (`#test` and `#test:coverage`
 * of every package in the list). `turbo-task-inputs.test.mjs` is the longest
 * file in `@mbe/scripts:test:coverage` — 67.68 s of that task's 116.21 s in CI
 * job 153276907901 — and that task is `Test (Node 22, rest)`'s critical path,
 * so the spawns must not creep back in silently.
 *
 * The snapshot holds resolved input PATHS and nothing is mutated while it is
 * held, so it is outside #12229's baseline rule: that rule governs task HASHES
 * read across a mutation. No probe in this suite edits a `turbo.json`, and
 * `appendProbe` only appends to files that are already tracked, so no
 * concurrent worker can add or remove a `.md` input under this snapshot.
 */
const SOURCE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "turbo-task-inputs.test.mjs"),
  "utf8"
);

describe("turbo-task-inputs reads markdown inputs from one shared dry-run", () => {
  it("spawns no per-package test dry-run for the markdown describes", () => {
    expect(SOURCE).not.toMatch(
      /\["run", "test", "test:coverage", `--filter=\$\{pkg\}`, "--dry-run=json"\]/
    );
  });

  it("takes one unfiltered test dry-run instead", () => {
    expect(SOURCE).toMatch(/\["run", "test", "test:coverage", "--dry-run=json"\]/);
  });

  it("fails loudly on a task the snapshot does not report, instead of resolving []", () => {
    // `byId[`${pkg}#test`]?.inputs ?? {}` let a package whose task id vanished
    // pass vacuously: an empty input list has no `.md` path in it either.
    expect(SOURCE).not.toMatch(/byId\[`\$\{pkg\}#test`\]\?\.inputs \?\? \{\}/);
    expect(SOURCE).toMatch(/the dry-run snapshot has no task \$\{taskId\}/);
  });
});
