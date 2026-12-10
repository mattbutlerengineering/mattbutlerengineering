import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

/**
 * #11718: `$(grep -c ... || echo 0)` captures "0\n0" on zero matches, so the
 * later `[ "$VAR" -gt 0 ]` prints "integer expression expected". Runs the real
 * step under `bash -ec` (GitHub Actions' default shell) on a clean diff.
 */
const STEP = getStep(getJob(loadWorkflow("auto-review.yml"), "review"), "Run review checks");

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auto-review-zero-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("auto-review.yml zero-match counts (#11718)", () => {
  it("runs clean under bash -ec with no integer-expression errors on a clean diff", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,1 +1,2 @@",
      "+export const a = 1;",
      "",
    ].join("\n");
    writeFileSync(join(dir, "diff.txt"), diff);
    writeFileSync(join(dir, "gh"), `#!/bin/bash\ncat "${join(dir, "diff.txt")}"\n`);
    writeFileSync(join(dir, "node"), "#!/bin/bash\nexit 0\n");
    chmodSync(join(dir, "gh"), 0o755);
    chmodSync(join(dir, "node"), 0o755);
    writeFileSync(join(dir, "changed.txt"), "src/a.ts\n");
    const out = join(dir, "out.txt");
    writeFileSync(out, "");
    const script = STEP.run.replaceAll("/tmp/changed-files.txt", join(dir, "changed.txt"));
    const r = spawnSync("bash", ["-ec", script], {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}`, PR_NUMBER: "1", GITHUB_OUTPUT: out },
    });
    expect(r.stderr).not.toMatch(/integer expression expected/);
    expect(r.status).toBe(0);
  });
});
