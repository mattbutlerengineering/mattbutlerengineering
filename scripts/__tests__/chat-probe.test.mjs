import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { CHAT_TOOL_NAMES } from "../lib/chat-tool-names.mjs";
import {
  COST_CEILING_USD,
  DEPLOY_COST_CEILING_USD,
  DEPLOY_PROMPTS,
  ESTIMATED_COST_PER_REQUEST_USD,
  F36_COST_CEILING_USD,
  F36_PROMPTS,
  ISSUE_TITLE_PREFIX,
  NoAvailableTableError,
  PROBE_PROMPTS,
  PROMPT_DELAY_MS,
  buildIssue,
  buildRequestBody,
  classifyReply,
  createCostGuard,
  dedupeKey,
  formatDiagnostics,
  parseNdjson,
  resolveVenueId,
  runProbe,
} from "../lib/chat-probe.mjs";

const execFileAsync = promisify(execFile);

const text = (content) => ({ type: "text", content });
const element = (type = "StatusLED") => ({
  type: "element",
  element: { id: "e", type, props: {}, children: [] },
});
const prompt = (overrides = {}) => ({ id: "p", prompt: "hi", expect: "any", ...overrides });

describe("DEPLOY_PROMPTS (#11917)", () => {
  // The Owner's option 2 scope is "a small probe", not the original issue's
  // literal "at least five" (#11917 narrowing comment, 2026-12-13) — a few
  // prompts, deliberately fewer than the daily PROBE_PROMPTS set.
  it("is a small set, smaller than the daily probe, with unique ids", () => {
    expect(DEPLOY_PROMPTS.length).toBeGreaterThanOrEqual(2);
    expect(DEPLOY_PROMPTS.length).toBeLessThan(PROBE_PROMPTS.length);
    expect(new Set(DEPLOY_PROMPTS.map((p) => p.id)).size).toBe(DEPLOY_PROMPTS.length);
  });

  it("never includes a write prompt the probe would have to confirm", () => {
    expect(DEPLOY_PROMPTS.every((p) => p.expect !== "confirm")).toBe(true);
  });

  it("has its own cost ceiling sized to its own prompt count, never raising COST_CEILING_USD", () => {
    expect(DEPLOY_COST_CEILING_USD).toBeCloseTo(
      DEPLOY_PROMPTS.length * ESTIMATED_COST_PER_REQUEST_USD,
      6
    );
    expect(DEPLOY_COST_CEILING_USD).toBeLessThan(COST_CEILING_USD);
  });
});

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const toolGroupsSource = readFileSync(
  join(root, "services/agent/src/routes/gen-agent-tool-groups.ts"),
  "utf-8"
);
const tableStateMachineSource = readFileSync(
  join(root, "services/reservations/src/services/table-state-machine.ts"),
  "utf-8"
);

function parseStringArrayConst(source, name) {
  const match = source.match(new RegExp(`export const ${name}[^=]*=\\s*\\[([\\s\\S]*?)\\]`));
  if (!match) throw new Error(`Could not find ${name}`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function parseTableTransitions(source) {
  const match = source.match(/const TABLE_TRANSITIONS[^=]*=\s*\{([\s\S]*?)\};/);
  if (!match) throw new Error("Could not find TABLE_TRANSITIONS");
  const transitions = {};
  for (const entry of match[1].matchAll(/\b([A-Z]+)\s*:\s*\[([^\]]*)\]/g)) {
    transitions[entry[1]] = [...entry[2].matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
  }
  return transitions;
}

describe("PROBE_PROMPTS", () => {
  it("has at least 8 prompts with unique ids", () => {
    expect(PROBE_PROMPTS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(PROBE_PROMPTS.map((p) => p.id)).size).toBe(PROBE_PROMPTS.length);
  });

  it("includes at least one write prompt that must reach a confirmation", () => {
    expect(PROBE_PROMPTS.some((p) => p.expect === "confirm")).toBe(true);
  });

  it("probes a core confirmation-gated tool, not a FORM_COVERED_TOOL_NAMES tool (#13045)", () => {
    const coreTools = parseStringArrayConst(toolGroupsSource, "CORE_TOOL_NAMES");
    const formCoveredTools = parseStringArrayConst(toolGroupsSource, "FORM_COVERED_TOOL_NAMES");

    expect(coreTools).toContain("update_table_status");
    expect(formCoveredTools).not.toContain("update_table_status");
    expect(formCoveredTools).toEqual(
      expect.arrayContaining(["create_reservation", "seat_walk_in"])
    );

    const confirmProbes = PROBE_PROMPTS.filter((p) => p.expect === "confirm");
    expect(confirmProbes).toEqual([
      {
        id: "table-status-confirm-cancelled",
        prompt: "Update any available table's status to occupied right now.",
        expect: "confirm",
      },
    ]);

    for (const p of confirmProbes) {
      expect(p.id).not.toContain("walk-in");
      expect(p.prompt).not.toMatch(/\bwalk[- ]in\b/i);
      expect(p.prompt).not.toMatch(/\b(?:create|book|make)\b.*\breservation\b/i);
    }
  });

  it("uses a table status transition allowed by TABLE_TRANSITIONS (#13404)", () => {
    const transitions = parseTableTransitions(tableStateMachineSource);
    const confirmProbe = PROBE_PROMPTS.find((p) => p.id === "table-status-confirm-cancelled");
    expect(confirmProbe).toBeDefined();

    const match = confirmProbe.prompt.match(
      /\b(available|occupied|dirty|ready)\b[\s\S]*?\b(?:to|as)\s+(available|occupied|dirty|ready)\b/i
    );
    expect(match).not.toBeNull();
    const fromStatus = match[1].toUpperCase();
    const toStatus = match[2].toUpperCase();
    expect(transitions[fromStatus]).toContain(toStatus);
  });

  it("fits inside the cost ceiling", () => {
    expect(PROBE_PROMPTS.length * ESTIMATED_COST_PER_REQUEST_USD).toBeLessThanOrEqual(
      COST_CEILING_USD
    );
  });
});

describe("parseNdjson", () => {
  it("parses lines, skipping blanks and unparseable lines", () => {
    const events = parseNdjson('\n{"type":"text","content":"a"}\nnot json\n');
    expect(events).toEqual([{ type: "text", content: "a" }]);
  });
});

describe("classifyReply", () => {
  it("passes a clean text reply", () => {
    const result = classifyReply(prompt(), {
      status: 200,
      events: [text("You have 3 tables free.")],
    });
    expect(result).toEqual({ verdict: "pass", failures: [] });
  });

  it.each([
    ["element call text", "ReservationList(reservations=[{time: 1}])", "raw-element-call"],
    ["TimeSlots call", 'TimeSlots(date="Monday")', "raw-element-call"],
    ["object-arg call", "ReservationList({ reservations: [] })", "raw-element-call"],
    ["array-arg call", 'TimeSlots(["19:00"])', "raw-element-call"],
    ["empty call", "StatusLED()", "raw-element-call"],
    ["JSONL patch", '{"op":"add","path":"/x"}', "raw-tool-json"],
    ["tool json", '{"toolName":"get_table_status"}', "raw-tool-json"],
    ["stack trace", "TypeError: boom\n    at foo (/app/x.js:1:2)", "stack-trace"],
    ["undefined", "Table undefined is free", "undefined-text"],
    ["placeholder braces", "Hello {{guestName}}", "unrendered-placeholder"],
    ["placeholder prose", "[ReservationList elements show here]", "unrendered-placeholder"],
    ["seam fallback", "Component could not be displayed", "seam-fallback"],
  ])("flags %s", (_label, content, code) => {
    const result = classifyReply(prompt(), { status: 200, events: [text(content)] });
    expect(result.verdict).toBe("fail");
    expect(result.failures.map((f) => f.code)).toContain(code);
  });

  it("flags a $genError reply", () => {
    const result = classifyReply(prompt(), {
      status: 200,
      events: [{ $genError: "Generation failed before a UI came back." }],
    });
    expect(result.failures.map((f) => f.code)).toContain("gen-error");
  });

  it("treats a busy upstream message as inconclusive, not a failure", () => {
    const result = classifyReply(prompt(), {
      status: 200,
      events: [{ $genError: "The assistant is busy right now. Wait a minute, then try again." }],
    });
    expect(result.verdict).toBe("inconclusive");
  });

  it("treats 429 and the spend-ceiling 503 as inconclusive and other non-200s as failures", () => {
    expect(classifyReply(prompt(), { status: 429, events: [] }).verdict).toBe("inconclusive");
    const ceiling = { type: "urn:mbe:problem:gen-spend-ceiling-reached", status: 503 };
    expect(classifyReply(prompt(), { status: 503, events: [ceiling] }).verdict).toBe(
      "inconclusive"
    );
    // Any other 503 (agent-api down behind the load balancer) is an outage to report.
    const down = classifyReply(prompt(), { status: 503, events: [] });
    expect(down.failures.map((f) => f.code)).toEqual(["http-503"]);
    const bad = classifyReply(prompt(), { status: 500, events: [] });
    expect(bad.failures.map((f) => f.code)).toEqual(["http-500"]);
  });

  it("names the transport error when the request never got a response (HTTP 0)", () => {
    const result = classifyReply(prompt(), { status: 0, events: [], error: "fetch failed" });
    expect(result.failures).toEqual([{ code: "http-0", detail: "HTTP 0: fetch failed" }]);
  });

  it("flags an empty reply", () => {
    const result = classifyReply(prompt(), { status: 200, events: [] });
    expect(result.failures.map((f) => f.code)).toContain("empty-reply");
  });

  it("flags a missing element when one is expected", () => {
    const result = classifyReply(prompt({ expect: "element" }), {
      status: 200,
      events: [text("All tables are free.")],
    });
    expect(result.failures.map((f) => f.code)).toContain("missing-element");
    expect(
      classifyReply(prompt({ expect: "element" }), { status: 200, events: [element()] }).verdict
    ).toBe("pass");
  });

  it("treats a card-only reply (resource_card, no text) as content, not empty", () => {
    const card = {
      type: "resource_card",
      cardId: "c1",
      toolName: "get_table_status",
      title: "Tables",
    };
    expect(classifyReply(prompt(), { status: 200, events: [card] }).verdict).toBe("pass");
  });

  it("accepts a resource_card as the rendered view for an element prompt", () => {
    const card = { type: "resource_card", cardId: "c1", toolName: "get_table_status" };
    expect(
      classifyReply(prompt({ expect: "element" }), { status: 200, events: [card] }).verdict
    ).toBe("pass");
  });

  it("does not scan resource_card fields for leak patterns (text only)", () => {
    const card = { type: "resource_card", cardId: "c1", title: "undefined StatusLED()" };
    expect(classifyReply(prompt(), { status: 200, events: [card] }).verdict).toBe("pass");
  });

  it("requires an action_request for a confirm prompt", () => {
    const missing = classifyReply(prompt({ expect: "confirm" }), {
      status: 200,
      events: [text("Which table?")],
    });
    expect(missing.failures.map((f) => f.code)).toContain("missing-confirmation");
    const ok = classifyReply(prompt({ expect: "confirm" }), {
      status: 200,
      events: [
        { type: "action_request", actionId: "a", toolName: "update_table_status", toolInput: {} },
      ],
    });
    expect(ok.verdict).toBe("pass");
  });
});

describe("dedupeKey", () => {
  const results = [
    { id: "b", failures: [{ code: "x" }] },
    { id: "a", failures: [{ code: "y" }, { code: "x" }] },
  ];

  it("is stable across ordering and ignores passing prompts", () => {
    const reversed = [...results].reverse().map((r) => ({
      ...r,
      failures: [...r.failures].reverse(),
    }));
    expect(dedupeKey(results)).toBe(dedupeKey(reversed));
    expect(dedupeKey([...results, { id: "ok", failures: [] }])).toBe(dedupeKey(results));
  });

  it("changes when the failing set changes", () => {
    expect(dedupeKey(results)).not.toBe(dedupeKey(results.slice(0, 1)));
  });
});

describe("cost guard", () => {
  it("refuses a request that would pass the ceiling", () => {
    const guard = createCostGuard({ ceilingUsd: 0.01, perRequestUsd: 0.005 });
    expect(guard.tryReserve()).toBe(true);
    expect(guard.tryReserve()).toBe(true);
    expect(guard.tryReserve()).toBe(false);
    expect(guard.spentUsd()).toBeCloseTo(0.01);
  });
});

describe("buildRequestBody / never confirms", () => {
  it("never carries actionConfirm", () => {
    for (const p of PROBE_PROMPTS) {
      const body = buildRequestBody(p, { venueId: "v1", timeZone: "UTC" });
      expect(body).not.toHaveProperty("actionConfirm");
      expect(body.messages).toEqual([{ role: "user", content: p.prompt }]);
      expect(body.venueId).toBe("v1");
    }
  });

  it("runProbe never sends a confirm and stops after the confirmation", async () => {
    const bodies = [];
    const send = async (body) => {
      bodies.push(body);
      return {
        status: 200,
        events: [
          {
            type: "action_request",
            actionId: "a",
            toolName: "update_table_status",
            toolInput: {},
          },
        ],
      };
    };
    const report = await runProbe({
      send,
      context: { venueId: "v1", timeZone: "UTC" },
      sleep: async () => {},
    });
    expect(bodies.length).toBe(PROBE_PROMPTS.length);
    expect(bodies.every((b) => b.actionConfirm === undefined)).toBe(true);
    expect(JSON.stringify(bodies)).not.toContain("actionConfirm");
    expect(JSON.stringify(bodies)).not.toMatch(/I confirm the pending/);
    expect(report.spentUsd).toBeLessThanOrEqual(COST_CEILING_USD);
  });

  it("runProbe stops sending once the cost guard refuses", async () => {
    let calls = 0;
    const send = async () => {
      calls += 1;
      return { status: 200, events: [text("ok")] };
    };
    const report = await runProbe({
      send,
      context: { venueId: "v1", timeZone: "UTC" },
      guard: createCostGuard({ ceilingUsd: 0.01, perRequestUsd: 0.005 }),
      sleep: async () => {},
    });
    expect(calls).toBe(2);
    expect(report.skipped).toBeGreaterThan(0);
  });

  it("spaces sent prompts out so a free-tier key does not hit its per-minute limit (#11118)", async () => {
    const delays = [];
    const sleep = async (ms) => {
      delays.push(ms);
    };
    const send = async () => ({ status: 200, events: [text("ok")] });
    await runProbe({ send, context: { venueId: "v1", timeZone: "UTC" }, sleep });
    // One gap less than the number of prompts sent: no wait before the first.
    expect(delays).toEqual(Array(PROBE_PROMPTS.length - 1).fill(PROMPT_DELAY_MS));
  });

  it("runProbe never waits before a request the cost guard skips", async () => {
    let sleeps = 0;
    const sleep = async () => {
      sleeps += 1;
    };
    const send = async () => ({ status: 200, events: [text("ok")] });
    await runProbe({
      send,
      context: { venueId: "v1", timeZone: "UTC" },
      guard: createCostGuard({ ceilingUsd: 0.01, perRequestUsd: 0.005 }),
      sleep,
    });
    // 2 requests sent, the rest skipped by the guard: only 1 gap between sends.
    expect(sleeps).toBe(1);
  });
});

describe("failure diagnostics (#13915)", () => {
  const context = { venueId: "venue_1", timeZone: "UTC" };
  const write = prompt({ id: "w", expect: "confirm" });
  const runOne = async (probe, reply) => {
    const report = await runProbe({ send: async () => reply, context, prompts: [probe] });
    return report.results[0];
  };

  it("records venue id, status, event types and tool names on a failed case", async () => {
    const result = await runOne(write, {
      status: 200,
      events: [
        { type: "tool_status", tool: "get_table_status", status: "running" },
        { type: "resource_card", toolName: "get_table_status" },
        text("No table"),
        text(" is free."),
      ],
    });
    expect(result.diagnostics).toEqual({
      venueId: "venue_1",
      status: 200,
      eventTypes: ["tool_status", "resource_card", "text x2"],
      toolNames: ["get_table_status"],
    });
    expect(formatDiagnostics(result)).toBe(
      "diagnostics w: venue=venue_1 status=200 events=tool_status,resource_card,text x2 tools=get_table_status"
    );
  });

  it("never carries reply text, tool arguments or guest data", async () => {
    const secret = "Hannah Smith hannah@example.com";
    const result = await runOne(write, {
      status: 200,
      events: [
        text(secret),
        { type: "tool_status", tool: "search_guests", output: { name: secret } },
        { type: "question", question: secret, options: [secret] },
        { type: secret, toolName: secret, toolInput: { guest: secret } },
        { $genError: secret },
      ],
    });
    const logged = `${JSON.stringify(result.diagnostics)}\n${formatDiagnostics(result)}`;
    expect(logged).not.toMatch(/Hannah|example\.com/);
    expect(result.diagnostics.toolNames).toEqual(["search_guests", "unrecognized"]);
    expect(result.diagnostics.eventTypes).toEqual([
      "text",
      "tool_status",
      "question",
      "unrecognized",
      "$genError",
    ]);
  });

  it("never prints a model-invented tool name", async () => {
    const result = await runOne(write, {
      status: 200,
      events: [
        { type: "tool_status", tool: "lookup_hannah_smith", status: "running" },
        { type: "tool_status", tool: "get_table_status", status: "running" },
        { type: "resource_card", toolName: "seat_hannah_smith" },
      ],
    });
    expect(result.diagnostics.toolNames).toEqual(["unrecognized", "get_table_status"]);
    expect(JSON.stringify(result.diagnostics) + formatDiagnostics(result)).not.toContain("hannah");
  });

  it("knows exactly the chat tools the agent service defines (drift)", () => {
    const routes = join(dirname(fileURLToPath(import.meta.url)), "../../services/agent/src/routes");
    const read = (file) => readFileSync(join(routes, file), "utf8");
    const built = [
      ...read("__snapshots__/gen-agent-tools.snapshot.test.ts.snap").matchAll(
        /^ {4}"name": "([a-z_]+)",$/gm
      ),
    ].map((match) => match[1]);
    // Added per request, so the snapshot of built tools does not list it.
    const codeMode = /CODE_MODE_TOOL_NAME = "([a-z_]+)"/.exec(read("gen-agent-code-mode.ts"))[1];

    expect(built).toContain("update_table_status");
    expect([...CHAT_TOOL_NAMES].sort()).toEqual([...built, codeMode].sort());
  });

  it("says none when a failed reply had no events", async () => {
    const result = await runOne(write, { status: 500, events: [] });
    expect(formatDiagnostics(result)).toBe(
      "diagnostics w: venue=venue_1 status=500 events=none tools=none"
    );
  });

  it("records nothing for a passing case", async () => {
    const result = await runOne(prompt(), { status: 200, events: [text("ok")] });
    expect(result).not.toHaveProperty("diagnostics");
    expect(formatDiagnostics(result)).toBeNull();
  });
});

describe("resolveVenueId", () => {
  it("returns the configured venue id without calling listVenues or listTables", async () => {
    let venueCalls = 0;
    let tableCalls = 0;
    const listVenues = async () => {
      venueCalls += 1;
      return [{ id: "should-not-be-used" }];
    };
    const listTables = async () => {
      tableCalls += 1;
      return [{ status: "AVAILABLE" }];
    };
    const id = await resolveVenueId({ configuredVenueId: "v1", listVenues, listTables });
    expect(id).toBe("v1");
    expect(venueCalls).toBe(0);
    expect(tableCalls).toBe(0);
  });

  it("picks the first visible venue with an AVAILABLE table when unset (#13915)", async () => {
    const checkedVenues = [];
    const listVenues = async () => [{ id: "v1" }, { id: "v2" }, { id: "v3" }];
    const listTables = async (venueId) => {
      checkedVenues.push(venueId);
      if (venueId === "v1") return [{ status: "OCCUPIED" }, { status: "DIRTY" }];
      if (venueId === "v2") return [{ status: "READY" }, { status: "AVAILABLE" }];
      return [{ status: "AVAILABLE" }];
    };
    const id = await resolveVenueId({ configuredVenueId: "", listVenues, listTables });
    expect(id).toBe("v2");
    expect(checkedVenues).toEqual(["v1", "v2"]);
  });

  it("throws NoAvailableTableError when visible venues exist but none has an AVAILABLE table (#13915)", async () => {
    const listVenues = async () => [{ id: "v1" }, { id: "v2" }];
    const listTables = async (venueId) =>
      venueId === "v1" ? [{ status: "OCCUPIED" }] : [{ status: "READY" }, { status: "DIRTY" }];
    await expect(
      resolveVenueId({ configuredVenueId: "", listVenues, listTables })
    ).rejects.toBeInstanceOf(NoAvailableTableError);
    await expect(resolveVenueId({ configuredVenueId: "", listVenues, listTables })).rejects.toThrow(
      /no available table/i
    );
  });

  it("throws when the E2E user has no visible venue", async () => {
    const listVenues = async () => [];
    const listTables = async () => [{ status: "AVAILABLE" }];
    await expect(resolveVenueId({ configuredVenueId: "", listVenues, listTables })).rejects.toThrow(
      /no venue/i
    );
  });
});

describe("chat-probe runner venue lookup (#13915)", () => {
  it("lists venues and tables with GET only, reports no available table distinctly, and writes no issue files", async () => {
    const requests = [];
    const server = createServer((req, res) => {
      requests.push({ method: req.method, url: req.url });
      res.setHeader("content-type", "application/json");
      if (req.url?.startsWith("/api/v1/venues")) {
        res.end(JSON.stringify({ data: [{ id: "v1" }, { id: "v2" }] }));
        return;
      }
      if (req.url?.startsWith("/api/v1/tables")) {
        res.end(JSON.stringify({ data: [{ id: "t1", status: "OCCUPIED" }] }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "unexpected request" }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const outDir = mkdtempSync(join(tmpdir(), "chat-probe-13915-"));
    try {
      const { stdout, stderr } = await execFileAsync(
        process.execPath,
        [join(root, "scripts/chat-probe.mjs"), outDir],
        {
          env: {
            ...process.env,
            CHAT_PROBE_TOKEN: "test-token",
            CHAT_PROBE_VENUE_ID: "",
            CHAT_PROBE_URL: `http://127.0.0.1:${port}/api/gen/agent`,
          },
        }
      );
      expect(stdout + stderr).toMatch(/no available table/i);
      expect(requests).toEqual([
        { method: "GET", url: "/api/v1/venues?limit=25" },
        { method: "GET", url: "/api/v1/tables?venueId=v1&activeOnly=true&limit=100" },
        { method: "GET", url: "/api/v1/tables?venueId=v2&activeOnly=true&limit=100" },
      ]);
      const report = JSON.parse(readFileSync(join(outDir, "report.json"), "utf8"));
      expect(report.status).toBe("skipped");
      expect(report.reason).toBe("no-available-table");
      expect(report.results).toEqual([]);
      expect(existsSync(join(outDir, "issue.json"))).toBe(false);
      expect(existsSync(join(outDir, "issue-body.md"))).toBe(false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe("F36_PROMPTS", () => {
  it("has exactly 20 prompts with unique ids, fitting the raised ceiling", () => {
    expect(F36_PROMPTS.length).toBe(20);
    expect(new Set(F36_PROMPTS.map((p) => p.id)).size).toBe(20);
    expect(F36_PROMPTS.length * ESTIMATED_COST_PER_REQUEST_USD).toBeLessThanOrEqual(
      F36_COST_CEILING_USD
    );
  });

  it("raises the ceiling only for this set, never touching the default one", () => {
    expect(F36_COST_CEILING_USD).toBeGreaterThan(COST_CEILING_USD);
  });

  it("never carries a write prompt the probe cannot confirm", () => {
    expect(F36_PROMPTS.every((p) => p.expect !== "confirm")).toBe(true);
  });

  it("includes the Alice Johnson multi-date lookup and the es-MX / fr-CA scenarios", () => {
    expect(F36_PROMPTS.some((p) => p.prompt.includes("Alice Johnson"))).toBe(true);
    expect(F36_PROMPTS.some((p) => p.id.includes("es-mx"))).toBe(true);
    expect(F36_PROMPTS.some((p) => p.id.includes("fr-ca"))).toBe(true);
  });
});

describe("buildIssue", () => {
  const results = [
    {
      id: "table-status",
      prompt: "x",
      failures: [{ code: "raw-element-call", detail: "StatusLED(" }],
    },
  ];

  it("returns null when nothing failed", () => {
    expect(buildIssue([{ id: "a", failures: [] }], { runUrl: "u" })).toBeNull();
  });

  it("builds a title carrying the stable prefix and dedupe key and a body naming each failure", () => {
    const issue = buildIssue(results, { runUrl: "https://example.test/run/1" });
    expect(ISSUE_TITLE_PREFIX).toBe("Chat probe: live chat regression");
    expect(issue.title.startsWith(ISSUE_TITLE_PREFIX)).toBe(true);
    expect(issue.title).toContain(dedupeKey(results));
    expect(issue.body).toContain("table-status");
    expect(issue.body).toContain("raw-element-call");
    expect(issue.body).toContain("https://example.test/run/1");
  });
});
