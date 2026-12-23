/**
 * Unit tests for scripts/analyze-session-tokens.mjs (#13267).
 *
 * Covers transcript parsing (deduplicating repeated `usage` across streaming
 * chunks sharing the same `message.id`), tool-call classification, proportional
 * token/turn attribution, retry/typecheck failure detection, aggregate threshold
 * decisions, transcript discovery, and Markdown formatting.
 */

import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  encodeClaudeProjectDir,
  parseTranscriptJsonl,
  classifyToolCall,
  analyzeSession,
  aggregateSessions,
  formatMarkdownReport,
  discoverTranscriptFiles,
  runAnalysis,
} from "../analyze-session-tokens.mjs";

const tempDirs = [];

function makeTempDir(prefix = "session-token-audit-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function toJsonl(rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

function assistantLine({
  id,
  uuid = `${id}-chunk`,
  model = "claude-sonnet-5-5",
  usage = {},
  content = [],
  timestamp = "2026-12-20T12:00:00Z",
}) {
  return {
    type: "assistant",
    uuid,
    timestamp,
    message: {
      id,
      model,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        ...usage,
      },
      content,
    },
  };
}

function toolResultLine({ toolUseId, content = "", isError = false }) {
  return {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: toolUseId,
          content,
          is_error: isError,
        },
      ],
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("encodeClaudeProjectDir", () => {
  it("replaces slashes and dots with hyphens to match Claude Code project dirs", () => {
    expect(encodeClaudeProjectDir("/Users/mbutler/github/mattbutlerengineering")).toBe(
      "-Users-mbutler-github-mattbutlerengineering"
    );
    expect(encodeClaudeProjectDir("/tmp/my.project/sub")).toBe("-tmp-my-project-sub");
  });
});

describe("parseTranscriptJsonl", () => {
  it("deduplicates assistant chunks sharing the same message.id and merges content blocks", () => {
    const jsonl = toJsonl([
      assistantLine({
        id: "msg_1",
        uuid: "u1",
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_creation_input_tokens: 200,
          cache_read_input_tokens: 1000,
        },
        content: [{ type: "thinking", thinking: "hmm" }],
      }),
      assistantLine({
        id: "msg_1",
        uuid: "u2",
        usage: {
          input_tokens: 100,
          output_tokens: 196,
          cache_creation_input_tokens: 200,
          cache_read_input_tokens: 1000,
        },
        content: [{ type: "tool_use", id: "tu_1", name: "Read", input: { file_path: "a.ts" } }],
      }),
    ]);

    const parsed = parseTranscriptJsonl(jsonl);

    expect(parsed.turns).toHaveLength(1);
    expect(parsed.turns[0].messageId).toBe("msg_1");
    expect(parsed.turns[0].usage).toEqual({
      inputTokens: 100,
      outputTokens: 196,
      cacheCreationTokens: 200,
      cacheReadTokens: 1000,
    });
    expect(parsed.turns[0].toolCalls).toEqual([
      { id: "tu_1", name: "Read", input: { file_path: "a.ts" } },
    ]);
  });

  it("falls back to uuid when message.id is absent", () => {
    const jsonl = toJsonl([
      {
        type: "assistant",
        uuid: "only-uuid",
        timestamp: "2026-12-20T12:00:00Z",
        message: {
          model: "claude-sonnet-5-5",
          usage: { input_tokens: 10, output_tokens: 20 },
          content: [{ type: "text", text: "hi" }],
        },
      },
    ]);

    const parsed = parseTranscriptJsonl(jsonl);
    expect(parsed.turns).toHaveLength(1);
    expect(parsed.turns[0].messageId).toBe("only-uuid");
  });

  it("skips <synthetic> assistant messages, blank lines, and malformed JSON", () => {
    const raw = [
      "",
      "{not valid json",
      JSON.stringify(
        assistantLine({
          id: "msg_syn",
          model: "<synthetic>",
          usage: { input_tokens: 999, output_tokens: 999 },
          content: [{ type: "text", text: "synthetic" }],
        })
      ),
      JSON.stringify(
        assistantLine({
          id: "msg_real",
          usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: "text", text: "real" }],
        })
      ),
      "   ",
    ].join("\n");

    const parsed = parseTranscriptJsonl(raw);
    expect(parsed.turns).toHaveLength(1);
    expect(parsed.turns[0].messageId).toBe("msg_real");
    expect(parsed.malformedLines).toBe(1);
  });

  it("links user tool_result entries by tool_use_id with isError and text preview", () => {
    const jsonl = toJsonl([
      toolResultLine({
        toolUseId: "tu_err",
        isError: true,
        content: [{ type: "text", text: "src/foo.ts(1,2): error TS2322: Type string" }],
      }),
      toolResultLine({
        toolUseId: "tu_ok",
        isError: false,
        content: "All tests passed",
      }),
    ]);

    const parsed = parseTranscriptJsonl(jsonl);
    expect(parsed.toolResults.get("tu_err")).toEqual({
      isError: true,
      text: "src/foo.ts(1,2): error TS2322: Type string",
    });
    expect(parsed.toolResults.get("tu_ok")).toEqual({
      isError: false,
      text: "All tests passed",
    });
  });
});

describe("classifyToolCall", () => {
  it("classifies built-in and read-only Bash discovery calls as exploration", () => {
    for (const name of ["Read", "Grep", "Glob", "LS", "WebSearch", "WebFetch"]) {
      expect(classifyToolCall(name, {})).toEqual({ category: "exploration", isTypecheck: false });
    }

    const bashReadCommands = [
      "git grep foo",
      "rg pattern src/",
      "find apps -name '*.ts'",
      "ls -la services/",
      "cat package.json",
      "head -n 20 README.md",
      "tail -n 30 log.txt",
      "git log --oneline -n 10",
      "git diff main",
      "git status -sb",
      "git ls-files '*.ts'",
      "sed -n '1,40p' src/index.ts",
    ];
    for (const command of bashReadCommands) {
      expect(classifyToolCall("Bash", { command })).toEqual({
        category: "exploration",
        isTypecheck: false,
      });
    }
  });

  it("classifies test/lint/build/typecheck Bash commands as verification and flags typecheck", () => {
    expect(classifyToolCall("Bash", { command: "pnpm test" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "npx vitest run foo.test.ts" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "pnpm lint" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "pnpm exec prettier --check ." })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "pnpm build" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "node scripts/precheck.mjs" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "pnpm repo-audit" })).toEqual({
      category: "verification",
      isTypecheck: false,
    });
    expect(classifyToolCall("Bash", { command: "pnpm typecheck" })).toEqual({
      category: "verification",
      isTypecheck: true,
    });
    expect(classifyToolCall("Bash", { command: "npx tsc --noEmit" })).toEqual({
      category: "verification",
      isTypecheck: true,
    });
    expect(classifyToolCall("Bash", { command: "git push -u origin feat/x" })).toEqual({
      category: "verification",
      isTypecheck: true,
    });
  });

  it("classifies edit tools as edit", () => {
    for (const name of ["Edit", "MultiEdit", "Write", "NotebookEdit"]) {
      expect(classifyToolCall(name, {})).toEqual({ category: "edit", isTypecheck: false });
    }
  });

  it("classifies orchestration, GitHub, git mutations, and unknown tools as other", () => {
    for (const name of ["Agent", "Task", "Skill", "AskUserQuestion", "mcp__sentry__list_issues"]) {
      expect(classifyToolCall(name, {})).toEqual({ category: "other", isTypecheck: false });
    }
    expect(classifyToolCall("Bash", { command: "gh pr list --state open" }).category).toBe("other");
    expect(classifyToolCall("Bash", { command: "git commit -m 'msg'" }).category).toBe("other");
  });
});

describe("analyzeSession", () => {
  it("attributes tokens and turn weights proportionally across multi-tool turns and text_only", () => {
    const parsed = parseTranscriptJsonl(
      toJsonl([
        assistantLine({
          id: "t1",
          usage: {
            input_tokens: 100,
            output_tokens: 100,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 200,
          },
          content: [
            { type: "tool_use", id: "c1", name: "Read", input: { file_path: "a.ts" } },
            { type: "tool_use", id: "c2", name: "Edit", input: { file_path: "a.ts" } },
          ],
        }),
        assistantLine({
          id: "t2",
          usage: {
            input_tokens: 50,
            output_tokens: 50,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
          content: [{ type: "text", text: "Done." }],
        }),
      ])
    );

    const session = analyzeSession(parsed, { file: "/tmp/s1.jsonl", source: "main" });

    expect(session.turns).toBe(2);
    expect(session.totals.allTokens).toBe(500);
    expect(session.totals.nonCachedTokens).toBe(300);
    expect(session.totals.outputTokens).toBe(150);

    expect(session.byCategory.exploration.toolCalls).toBe(1);
    expect(session.byCategory.exploration.turns).toBeCloseTo(0.5);
    expect(session.byCategory.exploration.allTokens).toBeCloseTo(200);
    expect(session.byCategory.exploration.nonCachedTokens).toBeCloseTo(100);
    expect(session.byCategory.exploration.outputTokens).toBeCloseTo(50);

    expect(session.byCategory.edit.toolCalls).toBe(1);
    expect(session.byCategory.edit.turns).toBeCloseTo(0.5);
    expect(session.byCategory.edit.allTokens).toBeCloseTo(200);

    expect(session.byCategory.text_only.turns).toBeCloseTo(1);
    expect(session.byCategory.text_only.allTokens).toBeCloseTo(100);
  });

  it("detects typecheck failures and verify-edit-verify retry loops", () => {
    const parsed = parseTranscriptJsonl(
      toJsonl([
        assistantLine({
          id: "t1",
          usage: { input_tokens: 10, output_tokens: 10 },
          content: [
            { type: "tool_use", id: "v1", name: "Bash", input: { command: "pnpm typecheck" } },
          ],
        }),
        toolResultLine({
          toolUseId: "v1",
          isError: true,
          content: "src/index.ts(10,5): error TS2345: Argument of type string",
        }),
        assistantLine({
          id: "t2",
          usage: { input_tokens: 10, output_tokens: 10 },
          content: [
            { type: "tool_use", id: "e1", name: "Edit", input: { file_path: "src/index.ts" } },
          ],
        }),
        assistantLine({
          id: "t3",
          usage: { input_tokens: 10, output_tokens: 10 },
          content: [
            {
              type: "tool_use",
              id: "v2",
              name: "Bash",
              input: { command: "git push -u origin fix/test" },
            },
          ],
        }),
        toolResultLine({
          toolUseId: "v2",
          isError: false,
          content: "pre-push-typecheck: blocked due to TS errors",
        }),
      ])
    );

    const session = analyzeSession(parsed, { file: "/tmp/s2.jsonl", source: "subagent" });
    expect(session.typecheckCalls).toBe(2);
    expect(session.typecheckFailureCount).toBe(2);
    expect(session.verifyRetryLoops).toBe(2);
  });
});

describe("aggregateSessions", () => {
  it("returns insufficient_data when no sessions qualify", () => {
    const agg = aggregateSessions([]);
    expect(agg.available).toBe(false);
    expect(agg.recommendation).toBe("insufficient_data");
  });

  it("recommends proceed_to_lsp_trial when exploration or typecheck failure thresholds are met", () => {
    const highExplore = analyzeSession(
      parseTranscriptJsonl(
        toJsonl([
          assistantLine({
            id: "a1",
            usage: { input_tokens: 400, output_tokens: 100 },
            content: [{ type: "tool_use", id: "r1", name: "Grep", input: { pattern: "foo" } }],
          }),
          assistantLine({
            id: "a2",
            usage: { input_tokens: 100, output_tokens: 100 },
            content: [{ type: "tool_use", id: "e1", name: "Edit", input: {} }],
          }),
        ])
      ),
      { file: "s1.jsonl", source: "subagent" }
    );

    const agg = aggregateSessions([highExplore], {
      explorationThresholdPct: 25,
      typecheckFailureThresholdPct: 20,
    });

    expect(agg.available).toBe(true);
    expect(agg.recommendation).toBe("proceed_to_lsp_trial");
    expect(agg.bySource.subagent.sessionCount).toBe(1);
    expect(agg.bySource.main.sessionCount).toBe(0);
    expect(agg.reasons.some((r) => r.includes("exploration"))).toBe(true);
  });

  it("recommends skip_lsp_trial when both exploration and typecheck failures are below threshold", () => {
    const lowExplore = analyzeSession(
      parseTranscriptJsonl(
        toJsonl([
          assistantLine({
            id: "a1",
            usage: { input_tokens: 10, output_tokens: 10 },
            content: [{ type: "tool_use", id: "r1", name: "Read", input: {} }],
          }),
          assistantLine({
            id: "a2",
            usage: { input_tokens: 90, output_tokens: 90 },
            content: [{ type: "tool_use", id: "e1", name: "Edit", input: {} }],
          }),
        ])
      ),
      { file: "s1.jsonl", source: "main" }
    );

    const agg = aggregateSessions([lowExplore], {
      explorationThresholdPct: 25,
      typecheckFailureThresholdPct: 20,
    });

    expect(agg.recommendation).toBe("skip_lsp_trial");
    expect(agg.byCategoryPct.exploration.allTokens).toBeCloseTo(10);
    expect(agg.typecheckFailureSessionPct).toBe(0);
  });
});

describe("discoverTranscriptFiles & runAnalysis", () => {
  it("discovers main and subagent JSONL files newest-first and honors includeSubagents", () => {
    const dir = makeTempDir();
    const subDir = join(dir, "session-a", "subagents");
    mkdirSync(subDir, { recursive: true });

    const oldMain = join(dir, "old.jsonl");
    const newMain = join(dir, "new.jsonl");
    const subFile = join(subDir, "agent-1.jsonl");
    writeFileSync(oldMain, "");
    writeFileSync(newMain, "");
    writeFileSync(subFile, "");

    utimesSync(oldMain, 1000, 1000);
    utimesSync(subFile, 2000, 2000);
    utimesSync(newMain, 3000, 3000);

    const withSubs = discoverTranscriptFiles([dir, join(dir, "does-not-exist")], {
      includeSubagents: true,
    });
    expect(withSubs.map((f) => f.path)).toEqual([newMain, subFile, oldMain]);
    expect(withSubs.map((f) => f.source)).toEqual(["main", "subagent", "main"]);

    const mainOnly = discoverTranscriptFiles([dir], { includeSubagents: false });
    expect(mainOnly.map((f) => f.path)).toEqual([newMain, oldMain]);
  });

  it("filters out sessions below minTurns and formats a Markdown report", () => {
    const dir = makeTempDir();
    const shortFile = join(dir, "short.jsonl");
    const longFile = join(dir, "long.jsonl");

    writeFileSync(
      shortFile,
      toJsonl([
        assistantLine({
          id: "s1",
          usage: { input_tokens: 50, output_tokens: 50 },
          content: [{ type: "text", text: "short" }],
        }),
      ])
    );
    writeFileSync(
      longFile,
      toJsonl([
        assistantLine({
          id: "l1",
          usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500 },
          content: [{ type: "tool_use", id: "r1", name: "Read", input: {} }],
        }),
        assistantLine({
          id: "l2",
          usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500 },
          content: [{ type: "tool_use", id: "e1", name: "Edit", input: {} }],
        }),
        assistantLine({
          id: "l3",
          usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500 },
          content: [{ type: "tool_use", id: "v1", name: "Bash", input: { command: "pnpm test" } }],
        }),
      ])
    );

    const report = runAnalysis({ dirs: [dir], limit: 10, minTurns: 3, includeSubagents: true });
    expect(report.sessionCount).toBe(1);
    expect(report.skippedShort).toBe(1);

    const md = formatMarkdownReport(report);
    expect(md).toContain("exploration");
    expect(md).toContain("verification");
    expect(md).toContain("Recommendation");
  });
});
