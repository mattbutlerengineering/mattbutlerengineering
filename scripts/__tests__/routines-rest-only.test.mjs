import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const ROUTINE_FILES = readdirSync(resolve(ROOT, "docs/routines"))
  .filter((f) => f.endsWith(".md"))
  .sort()
  .map((f) => `docs/routines/${f}`);

const SKILL_FILES = [
  ".claude/skills/ideate/SKILL.md",
  ".claude/skills/ci-monitor/SKILL.md",
  ".claude/skills/chaos-agent/SKILL.md",
  ".claude/skills/learning-loop/SKILL.md",
  ".claude/skills/optimize-implement-queue/SKILL.md",
  ".claude/skills/ship-pr/SKILL.md",
  ".claude/skills/site-audit/SKILL.md",
];

const GRAPHQL_GH_RE = /(?:^|[^a-zA-Z0-9_])gh (?:pr|issue) (?:list|view|edit)\b/;
const WARNING_CONTEXT_RE = /\b(?:403|blocked|broken|graphql|never|avoid|do not|instead of)\b/i;

function findGraphqlGhCommands(markdown) {
  const findings = [];
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!GRAPHQL_GH_RE.test(line)) continue;
    if (WARNING_CONTEXT_RE.test(line)) continue;
    findings.push({ line: i + 1, text: line.trim() });
  }
  return findings;
}

describe("routines and migrated skills avoid GraphQL-blocked gh commands", () => {
  it.each([...ROUTINE_FILES, ...SKILL_FILES])("%s has no unguarded GraphQL gh call", (relPath) => {
    const content = readFileSync(resolve(ROOT, relPath), "utf8");
    expect(findGraphqlGhCommands(content)).toEqual([]);
  });
});
