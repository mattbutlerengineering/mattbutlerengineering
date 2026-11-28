import { describe, test, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runPreviewSweep } from "../preview-worker-sweep.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOW = readFileSync(
  resolve(__dirname, "../../.github/workflows/preview-teardown.yml"),
  "utf8"
);

// ---------------------------------------------------------------------------
// Workflow wiring (#4670): daily scheduled run deletes; dispatch stays dry-run
// ---------------------------------------------------------------------------

describe("preview-teardown.yml schedule", () => {
  test("has a daily schedule trigger on an off-minute cron", () => {
    const match = /^ {2}schedule:\s*\n(?:\s*#.*\n)*\s+- cron:\s*"([^"]+)"/m.exec(WORKFLOW);
    expect(match).not.toBeNull();
    const [minute, hour, dom, month, dow] = match[1].split(" ");
    expect(["0", "30"]).not.toContain(minute);
    expect(/^\d+$/.test(minute)).toBe(true);
    expect(/^\d+$/.test(hour)).toBe(true);
    expect([dom, month, dow]).toEqual(["*", "*", "*"]);
  });

  test("workflow_dispatch confirm input still defaults to false", () => {
    expect(WORKFLOW).toMatch(/confirm:[\s\S]*?default: false[\s\S]*?type: boolean/);
  });

  test("CONFIRM is true for schedule events and otherwise follows the dispatch input", () => {
    expect(WORKFLOW).toMatch(
      /CONFIRM: \$\{\{ github\.event_name == 'schedule' \|\| inputs\.confirm \}\}/
    );
  });

  test("no longer claims to be dispatch-only", () => {
    expect(WORKFLOW).not.toMatch(/deliberately dispatch-only/i);
  });

  test("the sweep step still opens with pipefail", () => {
    expect(WORKFLOW).toMatch(/set -euo pipefail/);
  });
});

// ---------------------------------------------------------------------------
// A scheduled run is `--confirm`: it must still never delete open/unknown PRs
// ---------------------------------------------------------------------------

describe("confirmed (scheduled) sweep stays fail-closed", () => {
  const run = async (prState) => {
    const deleteWorker = vi.fn(async () => 200);
    const summary = await runPreviewSweep({
      listWorkers: async () => ["mbe-preview-42-marketing", "butler-api"],
      getPrState: prState,
      deleteWorker,
      confirm: true,
    });
    return { deleteWorker, summary };
  };

  test("never deletes a Worker whose PR is open", async () => {
    const { deleteWorker, summary } = await run(async () => "OPEN");
    expect(deleteWorker).not.toHaveBeenCalled();
    expect(summary.deleted).toEqual([]);
  });

  test("never deletes a Worker whose PR state is unknown", async () => {
    for (const lookup of [
      async () => "",
      async () => "WEIRD",
      async () => undefined,
      async () => {
        throw new Error("gh failed");
      },
    ]) {
      const { deleteWorker } = await run(lookup);
      expect(deleteWorker).not.toHaveBeenCalled();
    }
  });

  test("deletes only the closed-PR preview", async () => {
    const { deleteWorker } = await run(async () => "MERGED");
    expect(deleteWorker.mock.calls.map((c) => c[0])).toEqual(["mbe-preview-42-marketing"]);
  });
});
