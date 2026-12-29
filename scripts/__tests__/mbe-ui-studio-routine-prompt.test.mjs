import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { HEARTBEAT_ISSUE_NUMBER } from "../routine-manifest.mjs";

const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

const doc = read("docs/routines/mbe-ui-studio.md");
const prompt = /^## Prompt\s*$\r?\n+```text\r?\n([\s\S]*?)\r?\n```/m.exec(doc)?.[1] ?? "";

describe("mbe-ui-studio routine", () => {
  it("fires four days a week", () => {
    const cron = /^cron:\s*"(.+)"$/m.exec(doc)?.[1] ?? "";
    const weekdays = cron.split(/\s+/).at(-1)?.split(",") ?? [];
    expect(weekdays).toHaveLength(4);
  });

  it("never merges its own pull request", () => {
    expect(prompt).toContain("never merge a pull request");
    expect(prompt).toContain("never enable auto-merge");
    expect(prompt).toContain("never add the `reviewed` label");
  });

  it("holds the pull request for the Owner before it leaves draft", () => {
    const draft = prompt.indexOf("draft=true");
    const hold = prompt.indexOf("labels[]=needs-review");
    const ready = prompt.indexOf("ccr/ready_for_review");
    expect(draft).toBeGreaterThan(-1);
    expect(hold).toBeGreaterThan(draft);
    expect(ready).toBeGreaterThan(hold);
  });

  it("stops while two of its pull requests wait", () => {
    expect(prompt).toContain("Two or more are open");
  });

  it("looks at all four widths", () => {
    for (const width of ["375", "768", "1024", "1440"]) expect(prompt).toContain(width);
  });

  it("captures signed-in screens with the sandbox browser", () => {
    expect(prompt).toContain("playwright.responsive.config.ts");
    expect(read("apps/hospitality/playwright.responsive.config.ts")).toContain(
      "process.env.UI_QUALITY_CHROMIUM"
    );
  });

  it("leaves the quality loop's state branch alone", () => {
    expect(prompt).toContain("Never write to the `ui-quality/ledger` branch");
  });

  it("counts only the Owner's unmarked comments, never a bot's", () => {
    expect(prompt).toContain('`user.type` is "User"');
    expect(prompt).toContain("`user.login` is `mattbutlerengineering`");
  });

  it("gates a follow-up push like a first one", () => {
    expect(prompt).toContain("gates of step 8a and the reviewer of step 8f");
    expect(prompt).toContain("Before every later push");
  });

  it("asks only for checks the sandbox can run", () => {
    expect(prompt).not.toContain("Run the existing e2e specs");
    expect(prompt).toContain("Hospitality E2E");
  });

  it("rebuilds before measuring bundle size", () => {
    const size = prompt.indexOf("pnpm size:check");
    const build = prompt.lastIndexOf("`pnpm build`", size);
    expect(build).toBeGreaterThan(prompt.indexOf("(8) Gates"));
    expect(prompt.slice(build, size)).not.toContain("--filter");
  });

  it("posts a heartbeat on every fire", () => {
    expect(prompt).toContain("heartbeat: mbe-ui-studio");
    expect(prompt).toContain(`issues/${HEARTBEAT_ISSUE_NUMBER}/comments`);
  });
});
