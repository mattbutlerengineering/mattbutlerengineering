/**
 * #12763 de-duped @mbe/cli's build to one invocation in scripts/precheck.mjs
 * (two concurrent cold-cache builds roughly doubled CPU time), but the
 * SKILL.md "Implementation pattern (Bash)" reference was never updated: it
 * still shows the arch-audit and drift lanes each building @mbe/cli inline,
 * which is exactly the pattern #12763 fixed in the real script. A developer
 * who copies that reference recreates the doubled build.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKILL = readFileSync(
  join(REPO_ROOT, ".claude", "skills", "local-ci-precheck", "SKILL.md"),
  "utf8"
);

function implementationBlock(text) {
  const afterHeading = text.split("Implementation pattern (Bash):")[1];
  if (!afterHeading) throw new Error('"Implementation pattern (Bash):" heading not found');
  const match = afterHeading.match(/```bash\n([\s\S]*?)\n```/);
  if (!match) throw new Error("no ```bash block follows the Implementation pattern heading");
  return match[1];
}

describe("local-ci-precheck SKILL.md matches scripts/precheck.mjs's de-duped build (#12763)", () => {
  it("builds @mbe/cli once in the Bash reference, not once per lane", () => {
    const block = implementationBlock(SKILL);
    const buildCount = block.split("pnpm build --filter").length - 1;
    expect(buildCount).toBe(1);
  });
});
