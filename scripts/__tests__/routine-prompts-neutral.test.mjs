import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(fileURLToPath(new URL("../../docs/routines", import.meta.url)));

/** Tokens only Claude Code understands. A routine prompt must not need them. */
const CLAUDE_ONLY = [
  /subagent_type/,
  /\bAgent tool\b/,
  /(^|[\s`(])\/(ideate|learning-loop|progress-tracker|optimize-implement-queue|decompose|site-audit)\b/m,
  /\bRemoteTrigger\b/,
];

const files = readdirSync(DIR).filter((f) => f.endsWith(".md"));

function isRetired(text) {
  return /^status:\s*retired\s*$/m.test(text.split("\n---")[0]);
}

function promptBlocks(text) {
  const after = text.split(/^## Prompt\s*$/m)[1] ?? "";
  return [...after.matchAll(/```[a-z]*\n([\s\S]*?)\n```/g)].map((m) => m[1]);
}

describe("routine prompts are agent-neutral", () => {
  const routines = files.filter((f) => f.startsWith("mbe-"));

  it("finds the routine files", () => {
    expect(routines.length).toBeGreaterThan(10);
  });

  for (const file of routines) {
    const text = readFileSync(join(DIR, file), "utf8");
    if (isRetired(text)) continue;

    it(`${file} has exactly one fenced prompt block`, () => {
      expect(promptBlocks(text)).toHaveLength(1);
    });

    it(`${file} prompt uses no Claude-only tokens`, () => {
      const [block = ""] = promptBlocks(text);
      for (const pattern of CLAUDE_ONLY) {
        expect(block, `${file} matches ${pattern}`).not.toMatch(pattern);
      }
    });
  }

  it("fix-protocol.md, which every prompt reads, uses no Claude-only tokens", () => {
    const text = readFileSync(join(DIR, "fix-protocol.md"), "utf8");
    for (const pattern of CLAUDE_ONLY) {
      expect(text, `fix-protocol.md matches ${pattern}`).not.toMatch(pattern);
    }
  });

  it("agent-neutral.md exists and each prompt block points at it", () => {
    const conv = readFileSync(join(DIR, "agent-neutral.md"), "utf8");
    expect(conv).toContain("# Agent-neutral routine conventions");
    for (const file of routines) {
      const text = readFileSync(join(DIR, file), "utf8");
      if (isRetired(text)) continue;
      const [block = ""] = promptBlocks(text);
      expect(block, `${file} must read agent-neutral.md`).toContain(
        "docs/routines/agent-neutral.md"
      );
    }
  });
});
