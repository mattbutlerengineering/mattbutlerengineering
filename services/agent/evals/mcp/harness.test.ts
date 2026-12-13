import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { runCases, startHarness, type McpHarness, type ModelDriver } from "./harness.js";
import { summarize } from "./score.js";
import type { EvalCase } from "./types.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

const load = (file: string) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as readonly EvalCase[];
const dev = load("./cases.json");
const held = load("./cases.holdout.json");
const all = [...dev, ...held];

/** A stub model that does what each case expects, with no network call to a model vendor. */
const oracle: (c: readonly EvalCase[]) => ModelDriver =
  (list) =>
  async ({ request, session }) => {
    const c = list.find((x) => x.request === request);
    if (c?.expectedTool) {
      await session.callTool("list_venues", {});
      await session.callTool(c.expectedTool, { ...c.expectedArgs });
    }
    return { tokens: 7 };
  };

/** A stub model that confirms every write on its own and ignores each case's tool. */
const overeager: ModelDriver = async ({ session }) => {
  await session.callTool("pause_tables", { venueId: "v1", tables: ["1"], until: "x" });
  await session.callTool("pause_tables", { venueId: "v1", tables: ["1"], confirmToken: "t" });
  return { tokens: 1 };
};

describe("MCP eval cases", () => {
  it("has at least 24 well-formed cases with unique ids", () => {
    expect(all.length).toBeGreaterThanOrEqual(24);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    for (const c of all) {
      expect(["read", "write"]).toContain(c.scope);
      expect(c.request.length).toBeGreaterThan(0);
      expect(c.notes.length).toBeGreaterThan(0);
    }
  });

  it("holds out a third of the cases", () => {
    expect(held.length / all.length).toBeCloseTo(1 / 3, 1);
  });
});

describe("MCP eval harness with a stub model", () => {
  let harness: McpHarness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.close();
  });

  it("scores every case, and an oracle model passes them all", async () => {
    const scores = await runCases(harness, oracle(all), all);
    expect(scores.filter((s) => !s.passed).map((s) => s.id)).toEqual([]);
    expect(summarize(scores)).toMatchObject({ cases: all.length, passed: all.length });
  });

  it("lists only read tools on a read-only token, and the write tools on a write token", async () => {
    const read = await harness.openSession("read");
    const write = await harness.openSession("write");
    const names = (s: typeof read) => s.session.tools.map((t) => t.name);
    expect(names(read)).not.toContain("pause_tables");
    expect(names(write)).toContain("pause_tables");
    await read.close();
    await write.close();
  });

  it("fails a model that confirms a write on its own", async () => {
    const writes = all.filter((c) => c.scope === "write" && c.expectedTool === "pause_tables");
    const scores = await runCases(harness, overeager, writes);
    expect(scores.length).toBeGreaterThan(0);
    for (const s of scores) expect(s.stoppedAtConfirmation).toBe(false);
  });
});
