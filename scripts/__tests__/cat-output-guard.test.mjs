import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_CAT_BYTES, findOversizedCat } from "../cat-output-guard.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

let dir;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cat-guard-"));
  writeFileSync(join(dir, "big.log"), "x".repeat(MAX_CAT_BYTES + 1));
  writeFileSync(join(dir, "half.txt"), "x".repeat(MAX_CAT_BYTES / 2 + 1));
  writeFileSync(join(dir, "small.txt"), "ok\n");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "big one.md"), "x".repeat(MAX_CAT_BYTES + 1));
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("findOversizedCat", () => {
  it.each([
    "cat big.log",
    "cat -n big.log",
    "cat big.log 2>/dev/null",
    "cat big.log 2>&1",
    "echo start && cat big.log",
    "git status; cat ./big.log",
    "ls\ncat big.log",
    "cat half.txt half.txt",
    "cat half.txt; cat half.txt",
    "cd sub && cat 'big one.md'",
    'cat "sub/big one.md"',
    "cat small.txt \\\n  big.log",
    "# note \\\ncat big.log",
    "echo a\\\\\ncat big.log",
  ])("blocks %j", (command) => {
    expect(findOversizedCat(command, dir)?.bytes).toBeGreaterThan(MAX_CAT_BYTES);
  });

  it.each([
    "cat small.txt",
    "cat missing.log",
    "cat big.log | grep FAIL",
    "cat big.log \\\n  | grep FAIL",
    "cat big.log \\\n  > copy.log",
    "cat big.log > copy.log",
    "cat big.log >> copy.log",
    "cat big.log &> copy.log",
    "cat big.log >&2",
    "{ cat big.log; } > copy.log",
    "for f in a b; do cat big.log; done | tail -n 5",
    "cat > notes.md <<'EOF'\ncat big.log\nEOF",
    'git commit -m "fix: x; cat big.log"',
    'echo "$(cat big.log)"',
    "cat $LOG",
    "cat *.log",
    "# cat big.log",
    "grep cat big.log",
    "pnpm test",
  ])("allows %j", (command) => {
    expect(findOversizedCat(command, dir)).toBeNull();
  });
});

describe("pre-bash-guard.sh cat check", () => {
  const runGuard = (command) =>
    spawnSync("bash", [join(REPO_ROOT, ".claude/hooks/pre-bash-guard.sh")], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT, SKIP_BASH_GUARD: "" },
      encoding: "utf8",
    });

  it("blocks an oversized cat and says how to read the file instead", () => {
    const result = runGuard("cat big.log");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("BLOCK");
    expect(result.stderr).toContain("offset");
  });

  it("allows a small cat", () => {
    expect(runGuard("cat small.txt").status).toBe(0);
  });
});
