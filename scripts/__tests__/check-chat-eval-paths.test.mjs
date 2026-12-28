import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  findChatEvalPathGaps,
  globToRegExp,
  listChatEvalFiles,
} from "../check-chat-eval-paths.mjs";

const R = "services/agent/src/routes";

describe("globToRegExp", () => {
  it("matches * within one path segment and ** across segments", () => {
    expect(globToRegExp(`${R}/gen-agent-*-tools.ts`).test(`${R}/gen-agent-guest-tools.ts`)).toBe(
      true
    );
    expect(globToRegExp(`${R}/gen-agent-*-tools.ts`).test(`${R}/x/gen-agent-a-tools.ts`)).toBe(
      false
    );
    expect(globToRegExp("evals/chat/**").test("evals/chat/a/b.json")).toBe(true);
    expect(globToRegExp("a.ts").test("aXts")).toBe(false);
  });
});

describe("findChatEvalPathGaps", () => {
  const triggers = [`${R}/gen-agent-prompt.ts`, `${R}/gen-agent-*-tools.ts`];

  it("passes when every file is covered and the allowlist is empty", () => {
    const files = [`${R}/gen-agent-prompt.ts`, `${R}/gen-agent-guest-tools.ts`];
    expect(findChatEvalPathGaps({ files, triggers, allowlist: [] })).toEqual({
      uncovered: [],
      staleAllowlist: [],
    });
  });

  it("fails a new gen-agent file absent from triggers and allowlist", () => {
    const files = [`${R}/gen-agent-prompt.ts`, `${R}/gen-agent-newthing.ts`];
    const gaps = findChatEvalPathGaps({ files, triggers, allowlist: [] });
    expect(gaps.uncovered).toEqual([`${R}/gen-agent-newthing.ts`]);
  });

  it("tolerates an allowlisted uncovered file", () => {
    const files = [`${R}/gen-agent-undo.ts`];
    const gaps = findChatEvalPathGaps({ files, triggers, allowlist: [`${R}/gen-agent-undo.ts`] });
    expect(gaps).toEqual({ uncovered: [], staleAllowlist: [] });
  });

  it("fails an allowlisted file that is now covered (ratchet shrinks)", () => {
    const files = [`${R}/gen-agent-prompt.ts`];
    const gaps = findChatEvalPathGaps({ files, triggers, allowlist: [`${R}/gen-agent-prompt.ts`] });
    expect(gaps.staleAllowlist).toEqual([`${R}/gen-agent-prompt.ts`]);
  });

  it("fails an allowlist entry whose file no longer exists", () => {
    const gaps = findChatEvalPathGaps({
      files: [],
      triggers,
      allowlist: [`${R}/gen-agent-gone.ts`],
    });
    expect(gaps.staleAllowlist).toEqual([`${R}/gen-agent-gone.ts`]);
  });
});

describe("listChatEvalFiles", () => {
  it("lists non-test gen-agent-*.ts plus the named files that exist", () => {
    const root = mkdtempSync(join(tmpdir(), "chat-eval-paths-"));
    try {
      const dir = join(root, R);
      mkdirSync(dir, { recursive: true });
      const libDir = join(root, "services/agent/src/lib");
      mkdirSync(libDir, { recursive: true });
      writeFileSync(join(libDir, "gen-config.ts"), "");
      writeFileSync(join(libDir, "gen-config.test.ts"), "");
      for (const f of [
        "gen-agent-a.ts",
        "gen-agent-a.test.ts",
        "gen-agent.ts",
        "gen-runner.ts",
        "gen-runner.test.ts",
        "gen-text-scrub.ts",
        "gen-stream.ts",
        "gen-stream.test.ts",
        "gen-provider.ts",
        "other.ts",
      ]) {
        writeFileSync(join(dir, f), "");
      }
      expect(listChatEvalFiles(root)).toEqual([
        "services/agent/src/lib/gen-config.ts",
        `${R}/gen-agent-a.ts`,
        `${R}/gen-provider.ts`,
        `${R}/gen-runner.ts`,
        `${R}/gen-stream.ts`,
        `${R}/gen-text-scrub.ts`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("chat-eval-paths allowlist", () => {
  it("records a reason beside every allowlisted file (#12178)", () => {
    const { files, reasons } = JSON.parse(
      readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "../chat-eval-paths-allowlist.json"),
        "utf8"
      )
    );
    for (const f of files) {
      expect(typeof reasons?.[f], `${f} has no reason`).toBe("string");
      expect(reasons[f].trim().length, `${f} reason is empty`).toBeGreaterThan(20);
    }
  });
});
