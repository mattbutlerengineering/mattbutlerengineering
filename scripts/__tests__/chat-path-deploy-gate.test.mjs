import { describe, expect, it } from "vitest";
import { changedFilesMatchChatPath, runCli } from "../lib/chat-path-deploy-gate.mjs";

const TRIGGER_PATTERNS = [
  "services/agent/src/routes/gen-agent-tools.ts",
  "services/agent/src/routes/gen-agent-*-tools.ts",
  "services/agent/evals/chat/**",
];

describe("changedFilesMatchChatPath", () => {
  it("matches an exact trigger path", () => {
    expect(
      changedFilesMatchChatPath(["services/agent/src/routes/gen-agent-tools.ts"], TRIGGER_PATTERNS)
    ).toBe(true);
  });

  it("does not match a file outside the trigger list", () => {
    expect(
      changedFilesMatchChatPath(["services/agent/src/routes/health.ts"], TRIGGER_PATTERNS)
    ).toBe(false);
  });

  it("matches a wildcard pattern", () => {
    expect(
      changedFilesMatchChatPath(
        ["services/agent/src/routes/gen-agent-booking-tools.ts"],
        TRIGGER_PATTERNS
      )
    ).toBe(true);
  });

  it("matches a ** directory pattern on a nested file", () => {
    expect(
      changedFilesMatchChatPath(["services/agent/evals/chat/cases.json"], TRIGGER_PATTERNS)
    ).toBe(true);
  });

  it("returns false for an empty change set", () => {
    expect(changedFilesMatchChatPath([], TRIGGER_PATTERNS)).toBe(false);
  });

  it("is false when every changed file is unrelated to chat", () => {
    expect(
      changedFilesMatchChatPath(
        ["services/users/src/routes/health.ts", "packages/database/src/index.ts"],
        TRIGGER_PATTERNS
      )
    ).toBe(false);
  });
});

describe("runCli", () => {
  it("requires a sha argument", () => {
    expect(() => runCli([], { diff: () => [], triggerPatterns: TRIGGER_PATTERNS })).toThrow(
      /usage/
    );
  });

  it("prints true when the diff matches a trigger path", () => {
    const writes = [];
    const write = (s) => writes.push(s);
    runCli(["abc123"], {
      diff: () => ["services/agent/evals/chat/cases.json"],
      triggerPatterns: TRIGGER_PATTERNS,
      write,
    });
    expect(writes.join("")).toBe("true\n");
  });

  it("prints false when the diff matches nothing", () => {
    const writes = [];
    const write = (s) => writes.push(s);
    runCli(["abc123"], {
      diff: () => ["services/users/src/routes/health.ts"],
      triggerPatterns: TRIGGER_PATTERNS,
      write,
    });
    expect(writes.join("")).toBe("false\n");
  });

  it("fails closed (prints true) when the diff cannot be computed", () => {
    const writes = [];
    const write = (s) => writes.push(s);
    runCli(["abc123"], {
      diff: () => {
        throw new Error("no such commit");
      },
      triggerPatterns: TRIGGER_PATTERNS,
      write,
    });
    expect(writes.join("")).toBe("true\n");
  });
});
