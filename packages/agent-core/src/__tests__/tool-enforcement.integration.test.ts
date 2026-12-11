// Runs runHardenedQuery against the real bundled Claude Code binary, with the
// model replaced by a local server that replays scripted tool calls. No API key
// and no network. This is the only test that can tell whether a permission
// check is actually consulted: that decision is made inside the binary.

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { createServer, type Server, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHardenedQuery } from "../run-hardened-query.js";
import { DEFAULT_SESSION_CONFIG } from "../types.js";

type ToolCall = readonly [name: string, input: Record<string, unknown>];

function reply(res: ServerResponse, block: object, delta: object, stopReason: string): void {
  const message = {
    id: "msg_scripted",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5",
    content: [],
    stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const events = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
}

/** Answers each tool-capable request with the next scripted call, then "done". */
function scriptedModel(script: readonly ToolCall[]): Server {
  let next = 0;
  return createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      for (const m of body.match(/"type":"tool_result".{0,500}/g) ?? []) process.stderr.write(`DIAG ${m}\n`);
      if (!req.url?.startsWith("/v1/messages") || req.url.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"input_tokens":1}');
        return;
      }
      const { tools } = JSON.parse(body) as { tools?: { name: string }[] };
      const call = tools?.some((t) => t.name === "Bash") ? script[next] : undefined;
      if (!call) {
        reply(res, { type: "text", text: "" }, { type: "text_delta", text: "done" }, "end_turn");
        return;
      }
      next += 1;
      reply(
        res,
        { type: "tool_use", id: `toolu_${next}`, name: call[0], input: {} },
        { type: "input_json_delta", partial_json: JSON.stringify(call[1]) },
        "tool_use"
      );
    });
  });
}

describe("tool enforcement inside a real agent session", () => {
  let root: string;
  let worktree: string;
  let outside: string;
  let server: Server | undefined;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "tool-enforcement-")));
    worktree = join(root, "worktree");
    outside = join(root, "outside");
    for (const dir of [worktree, outside, join(root, "home")]) mkdirSync(dir);
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  afterEach(() => {
    server?.close();
    vi.unstubAllEnvs();
  });

  async function runScript(script: readonly ToolCall[]): Promise<void> {
    const model = scriptedModel(script);
    server = model;
    await new Promise<void>((done) => model.listen(0, "127.0.0.1", done));
    const { port } = model.address() as AddressInfo;
    vi.stubEnv("HOME", join(root, "home"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(root, "home", ".claude"));
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-placeholder");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", undefined);
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", undefined);
    vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");

    const result = await runHardenedQuery({
      prompt: "go",
      cwd: worktree,
      model: "claude-sonnet-5",
      maxTurns: 10,
      maxBudgetUsd: 1,
      allowedTools: DEFAULT_SESSION_CONFIG.allowedTools,
    });
    expect(result.errorMessage).toBeNull();
    expect(result.resultMessage?.subtype).toBe("success");
  }

  it("denies a blocked Bash command and an out-of-worktree write", async () => {
    // Harmless on its own; the word alone trips the blocklist.
    await runScript([
      ["Bash", { command: `echo sudo > ${join(worktree, "blocked.txt")}` }],
      ["Write", { file_path: join(outside, "escaped.txt"), content: "x" }],
      ["Bash", { command: `echo ok > ${join(worktree, "allowed.txt")}` }],
      ["Write", { file_path: join(worktree, "written.txt"), content: "x" }],
    ]);

    expect(existsSync(join(worktree, "blocked.txt"))).toBe(false);
    expect(existsSync(join(outside, "escaped.txt"))).toBe(false);
    expect(existsSync(join(worktree, "allowed.txt"))).toBe(true);
    expect(existsSync(join(worktree, "written.txt"))).toBe(true);
  }, 90_000);

  it("does not show the parent's credentials to Bash", async () => {
    const secrets = ["GITHUB_TOKEN", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "DATABASE_URL"];
    for (const name of secrets) vi.stubEnv(name, "parent-only-value");
    const dump = join(worktree, "env.txt");

    await runScript([["Bash", { command: `env > ${dump}` }]]);

    const names = readFileSync(dump, "utf8")
      .split("\n")
      .map((line) => line.split("=")[0]);
    expect(names).toContain("PATH");
    for (const name of secrets) expect(names).not.toContain(name);
  }, 90_000);

  it("applies the same checks to a subagent's tool calls", async () => {
    await runScript([
      [
        "Agent",
        {
          description: "probe",
          prompt: "go",
          subagent_type: "general-purpose",
          run_in_background: false,
        },
      ],
      ["Bash", { command: `echo sudo > ${join(worktree, "sub-blocked.txt")}` }],
      ["Bash", { command: `echo ok > ${join(worktree, "sub-allowed.txt")}` }],
    ]);

    expect(existsSync(join(worktree, "sub-allowed.txt"))).toBe(true);
    expect(existsSync(join(worktree, "sub-blocked.txt"))).toBe(false);
  }, 90_000);
});
