import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { HEARTBEAT_ISSUE_NUMBER, ROUTINE_MANIFEST } from "../routine-manifest.mjs";

// The built-in GitHub MCP server is retired; the heartbeat the liveness
// sensor reads must be posted through `gh api` REST (#10818).
const ROUTINES = ["mbe-daily-issue", "mbe-auditor", "mbe-morning"];

describe("routine heartbeat uses gh api REST (#10818)", () => {
  for (const name of ROUTINES) {
    const text = readFileSync(resolve("docs/routines", `${name}.md`), "utf8");
    it(`${name} has no retired mcp__github__ tool`, () => {
      expect(text).not.toContain("mcp__github__");
    });
  }
});

// The number is written out in each prompt. A log moves to a new issue when it
// fills up (#14790), and a prompt left behind would post where nobody reads.
describe("every routine posts its heartbeat on the configured log", () => {
  const posting = readdirSync(resolve("docs/routines"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => ({ file, text: readFileSync(resolve("docs/routines", file), "utf8") }))
    .filter(({ text }) => /heartbeat: mbe-/.test(text) && /issues\/\d+\/comments/.test(text));

  it("finds a prompt for every routine the liveness check reads there", () => {
    const watched = ROUTINE_MANIFEST.filter(
      ({ signature }) => signature?.type === "heartbeat" && !signature.issueNumber
    ).map(({ name }) => `${name}.md`);
    expect(watched.length).toBeGreaterThan(10);
    expect(posting.map(({ file }) => file)).toEqual(expect.arrayContaining(watched));
  });

  it.each(posting)("$file", ({ text }) => {
    const numbers = [...text.matchAll(/issues\/(\d+)\/comments/g)].map((m) => Number(m[1]));
    expect(new Set(numbers)).toEqual(new Set([HEARTBEAT_ISSUE_NUMBER]));
    const named = [...text.matchAll(/comment on issue #(\d+)/g)].map((m) => Number(m[1]));
    expect(named.filter((n) => n !== HEARTBEAT_ISSUE_NUMBER)).toEqual([]);
  });
});
