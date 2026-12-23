import { describe, expect, it } from "vitest";
import {
  aggregateSessions,
  classifyToolCall,
  formatMarkdownReport,
  parseTranscriptLines,
} from "../analyze-session-tokens.mjs";

const line = (obj) => JSON.stringify(obj);

describe("classifyToolCall (#13267)", () => {
  it("classifies discovery, edit, validation, and other tool calls", () => {
    expect(classifyToolCall({ name: "Read", input: {} })).toBe("discovery");
    expect(classifyToolCall({ name: "Grep", input: {} })).toBe("discovery");
    expect(classifyToolCall({ name: "Glob", input: {} })).toBe("discovery");
    expect(classifyToolCall({ name: "Bash", input: { command: "rg foo src/" } })).toBe("discovery");
    expect(classifyToolCall({ name: "Bash", input: { command: "git show HEAD" } })).toBe(
      "discovery"
    );
    expect(classifyToolCall({ name: "Bash", input: { command: "sed -n 1,20p a.ts" } })).toBe(
      "discovery"
    );
    expect(classifyToolCall({ name: "Edit", input: {} })).toBe("edit");
    expect(classifyToolCall({ name: "Write", input: {} })).toBe("edit");
    expect(classifyToolCall({ name: "MultiEdit", input: {} })).toBe("edit");
    expect(classifyToolCall({ name: "Bash", input: { command: "pnpm typecheck" } })).toBe(
      "validation"
    );
    expect(classifyToolCall({ name: "Bash", input: { command: "git push origin feat" } })).toBe(
      "validation"
    );
    expect(classifyToolCall({ name: "Agent", input: {} })).toBe("other");
    expect(classifyToolCall({ name: "Bash", input: { command: "gh issue list" } })).toBe("other");
  });
});

describe("parseTranscriptLines (#13267)", () => {
  it("deduplicates streaming assistant chunks by message.id and buckets turns/tokens", () => {
    const lines = [
      line({
        type: "assistant",
        message: {
          id: "m1",
          usage: { input_tokens: 1, output_tokens: 10 },
          content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
        },
      }),
      line({
        type: "assistant",
        message: {
          id: "m1",
          usage: { input_tokens: 2, output_tokens: 20, cache_read_input_tokens: 78 },
          content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
        },
      }),
      line({
        type: "assistant",
        message: {
          id: "m2",
          usage: { input_tokens: 5, output_tokens: 15 },
          content: [{ type: "tool_use", id: "t2", name: "Edit", input: {} }],
        },
      }),
      line({
        type: "assistant",
        message: {
          id: "m3",
          usage: { input_tokens: 10, output_tokens: 30 },
          content: [{ type: "tool_use", id: "t3", name: "Bash", input: { command: "git push" } }],
        },
      }),
      line({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "t3", is_error: true, content: "TS2322" }],
        },
      }),
      line({
        type: "assistant",
        message: {
          id: "m4",
          usage: { input_tokens: 4, output_tokens: 6 },
          content: [{ type: "tool_use", id: "t4", name: "Edit", input: {} }],
        },
      }),
    ];

    const parsed = parseTranscriptLines(lines);
    expect(parsed.turns).toEqual({ discovery: 1, editRetry: 2, other: 1 });
    expect(parsed.tokens).toEqual({ discovery: 100, editRetry: 50, other: 20 });
    expect(parsed.nonCacheTokens).toBe(92);
    expect(parsed.prePushRuns).toBe(1);
    expect(parsed.prePushFails).toBe(1);
    expect(parsed.toolCounts.Read).toBe(1);
  });
});

describe("aggregateSessions & formatMarkdownReport (#13267)", () => {
  it("recommends PROCEED_TS_LSP_TRIAL when discovery >25% or pre-push fail >15%", () => {
    const highDiscovery = aggregateSessions([
      {
        turns: { discovery: 3, editRetry: 1, other: 6 },
        tokens: { discovery: 100, editRetry: 100, other: 800 },
        nonCacheTokens: 100,
        prePushRuns: 10,
        prePushFails: 0,
        toolCounts: { Read: 3 },
      },
    ]);
    expect(highDiscovery.discoveryTurnSharePct).toBe(30);
    expect(highDiscovery.recommendation).toBe("PROCEED_TS_LSP_TRIAL");
    expect(formatMarkdownReport(highDiscovery)).toContain("PROCEED_TS_LSP_TRIAL");

    const low = aggregateSessions([
      {
        turns: { discovery: 2, editRetry: 1, other: 7 },
        tokens: { discovery: 100, editRetry: 100, other: 800 },
        nonCacheTokens: 100,
        prePushRuns: 10,
        prePushFails: 1,
        toolCounts: { Bash: 7 },
      },
    ]);
    expect(low.recommendation).toBe("CLOSE_TRIAL_ISSUES");
    expect(low.prePushFailRatePct).toBe(10);
  });
});
