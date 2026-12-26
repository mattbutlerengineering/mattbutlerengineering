import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(join(root, ".github/workflows/chat-probe.yml"), "utf-8");
const runner = readFileSync(join(root, "scripts/chat-probe.mjs"), "utf-8");

describe("chat-probe workflow", () => {
  // Deploy Services ran 18 times on 2026-11-24; a probe per deploy would spend
  // past the shared $0.50/day gen ceiling and cut off real venues' chat.
  it("runs on demand and once a day, never per deploy", () => {
    expect(workflow).not.toContain("workflow_run");
    expect(workflow).toContain("workflow_dispatch");
    expect(workflow.match(/- cron:/g)).toHaveLength(1);
  });

  it("has least-privilege permissions and pipefail in piped run blocks", () => {
    expect(workflow).toMatch(/permissions:\n {2}contents: read\n {2}issues: write/);
    expect(workflow).toContain("set -o pipefail");
  });

  it("skips visibly when the venue secret is unset", () => {
    expect(workflow).toContain("CHAT_PROBE_VENUE_ID");
    expect(workflow).toContain("::notice::Chat probe skipped");
  });

  it("documents the venue fallback's AVAILABLE-table condition (#13957)", () => {
    const comments = workflow.replace(/\n# ?/g, " ");
    const secretRow = readFileSync(join(root, "docs/SECRETS.md"), "utf-8")
      .split("\n")
      .find((line) => line.startsWith("| `CHAT_PROBE_VENUE_ID`"));
    const condition = "first visible venue that has an `AVAILABLE` table";
    expect(comments).toContain(condition);
    expect(secretRow).toContain(condition);
  });

  it("files through the shared issue-filing CLI, not raw gh issue create", () => {
    expect(workflow).toContain("scripts/lib/file-issue-cli.mjs");
    expect(workflow).not.toMatch(/gh issue create/);
  });

  it("dedupes on the stable title prefix and comments repeat failures onto the open issue", () => {
    expect(workflow).toContain('--dedupe-key "Chat probe: live chat regression"');
    expect(workflow).toContain('--contains "Chat probe: live chat regression"');
    expect(workflow).toContain('--comment-body-file "$RUNNER_TEMP/chat-probe/issue-body.md"');
    expect(workflow).not.toContain('--contains "$title"');
  });

  it("pins every action by sha", () => {
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) {
      expect(line).toMatch(/@[0-9a-f]{40}/);
    }
  });
});

describe("chat-probe runner never confirms", () => {
  it("has no confirm path", () => {
    expect(runner).not.toContain("actionConfirm");
    expect(workflow).not.toContain("actionConfirm");
  });
});
