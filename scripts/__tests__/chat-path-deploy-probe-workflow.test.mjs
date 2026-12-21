import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflowPath = join(root, ".github/workflows/chat-path-deploy-probe.yml");
const workflow = readFileSync(workflowPath, "utf-8");
const parsed = load(workflow);

describe("chat-path-deploy-probe.yml (#11917)", () => {
  it("fires only on Deploy Services completing, or a manual dispatch", () => {
    expect(parsed.on.workflow_run.workflows).toEqual(["Deploy Services"]);
    expect(parsed.on.workflow_run.types).toEqual(["completed"]);
    expect(parsed.on.workflow_run.branches).toEqual(["main"]);
    expect(parsed.on).toHaveProperty("workflow_dispatch");
    // Never a schedule or a plain push — this is the per-deploy gate, not
    // another daily probe.
    expect(parsed.on).not.toHaveProperty("schedule");
    expect(parsed.on).not.toHaveProperty("push");
  });

  it("gates on the chat trigger-paths diff before spending anything", () => {
    expect(workflow).toContain("scripts/lib/chat-path-deploy-gate.mjs");
    expect(workflow).toMatch(/if: steps\.gate\.outputs\.should_run == 'true'/);
  });

  it("runs the small deploy prompt set, never the daily or F36 set", () => {
    expect(workflow).toContain("CHAT_PROBE_SET: deploy");
    expect(workflow).not.toContain("CHAT_PROBE_SET: f36");
  });

  it("fails the deploy check on a bad probe result", () => {
    expect(workflow).toMatch(/Fail deploy check on a bad probe result/);
    expect(workflow).toMatch(/if: steps\.probe\.outcome == 'failure'[\s\S]*?exit 1/);
  });

  it("files through the shared issue-filing CLI, not raw gh issue create", () => {
    expect(workflow).toContain("scripts/lib/file-issue-cli.mjs");
    expect(workflow).not.toMatch(/gh issue create/);
  });

  it("dedupes on the stable title prefix and comments repeat failures onto the open issue", () => {
    expect(workflow).toContain('--dedupe-key "Chat probe: live chat regression"');
    expect(workflow).toContain('--contains "Chat probe: live chat regression"');
    expect(workflow).toContain('--comment-body-file "$RUNNER_TEMP/chat-path-probe/issue-body.md"');
    expect(workflow).not.toContain('--contains "$title"');
  });

  it("has least-privilege permissions and pipefail in piped run blocks", () => {
    expect(parsed.permissions).toEqual({ contents: "read", issues: "write" });
    expect(workflow).toContain("set -o pipefail");
  });

  it("pins every action by full commit sha", () => {
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) {
      expect(line).toMatch(/@[0-9a-f]{40}/);
    }
  });

  it("passes the Auth0 token by masked step output, never GITHUB_ENV (CodeQL)", () => {
    expect(workflow).not.toContain("GITHUB_ENV");
    const steps = parsed.jobs.probe.steps;
    const mint = steps.find((s) => s.name?.startsWith("Mint E2E access token"));
    expect(mint.id).toBe("mint");
    const maskAt = mint.run.indexOf("::add-mask::");
    const outAt = mint.run.indexOf('token=$token" >> "$GITHUB_OUTPUT"');
    expect(maskAt).toBeGreaterThan(-1);
    expect(outAt).toBeGreaterThan(maskAt);
    const probe = steps.find((s) => s.id === "probe");
    expect(probe.env.CHAT_PROBE_TOKEN).toBe("${{ steps.mint.outputs.token }}");
  });

  it("never confirms a write (no actionConfirm path)", () => {
    expect(workflow).not.toContain("actionConfirm");
  });
});
