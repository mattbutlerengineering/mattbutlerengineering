import { describe, it, expect, vi, beforeEach } from "vitest";
// eslint-disable-next-line no-restricted-imports -- the agent's tools call the reservation API through it
import { createApiClient } from "@mbe/api-client";
import { genAgentRoutes } from "./gen-agent.js";
import { createConfirmedRuns } from "./gen-confirmed-runs.js";

/**
 * #11494: a confirm request that throws (Stop, dropped connection, stream timeout) re-arms
 * the card, and Confirm resends the same `actionId` while the first write may still run.
 */

// The route config itself, so each call below is one request's tool set.
vi.mock("./gen-route-factory.js", () => ({ createGenRoute: (config: unknown) => config }));
vi.mock("@mbe/api-client", () => ({ createApiClient: vi.fn() }));

const list = vi.fn();
const updateStatus = vi.fn();
const TABLES = { data: [{ id: "t1", tableNumber: "3", status: "OCCUPIED" }] };
const INPUT = { table: "3", status: "DIRTY" };
const SAVED = { table: { id: "t1", status: "DIRTY" } };
const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };

const route = genAgentRoutes as unknown as {
  getTools: (
    request: unknown,
    parsed: unknown
  ) => Promise<
    Record<string, { execute: (i: unknown, c: unknown) => Promise<Record<string, unknown>> }>
  >;
};

/** One confirm request's run of the confirmed write. */
async function confirm(actionId: string, toolInput: object = INPUT, userId = "user-1") {
  const tools = await route.getTools(
    { headers: {}, log, user: { id: userId } },
    {
      messages: [],
      venueId: "v1",
      actionConfirm: { actionId, toolName: "update_table_status", toolInput },
    }
  );
  return tools["update_table_status"]!.execute(toolInput, { toolCallId: "c", messages: [] });
}

const refusal = (status: number) =>
  Object.assign(new Error(`${status}`), {
    problemDetails: { type: "about:blank", title: "x", status, detail: "Refused." },
  });

describe("a resent confirm (#11494)", () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue(TABLES);
    updateStatus.mockReset().mockResolvedValue(SAVED.table);
    vi.mocked(createApiClient).mockReturnValue({ tables: { list, updateStatus } } as never);
  });

  it("joins a write still running instead of sending it again", async () => {
    let finish!: (value: unknown) => void;
    updateStatus.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    const first = confirm("running");
    await vi.waitFor(() => expect(updateStatus).toHaveBeenCalled());
    const second = confirm("running");
    finish(SAVED.table);

    expect(await first).toEqual(SAVED);
    expect(await second).toEqual(SAVED);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it("answers a finished write with its outcome", async () => {
    await confirm("done");

    expect(await confirm("done")).toEqual(SAVED);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it("does not resend a write whose save could not be confirmed", async () => {
    updateStatus.mockRejectedValue(new Error("socket hang up"));

    const first = await confirm("unsure");

    expect(first["error"]).toMatch(/^Couldn't confirm/);
    expect(await confirm("unsure")).toEqual(first);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the card was edited after the write ran", async () => {
    await confirm("edited");

    const second = await confirm("edited", { table: "3", status: "AVAILABLE" });

    expect(second["error"]).toMatch(/^Couldn't confirm/);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it("runs again after a refusal that wrote nothing", async () => {
    updateStatus.mockRejectedValueOnce(refusal(409));

    await confirm("refused");

    expect(await confirm("refused")).toEqual(SAVED);
    expect(updateStatus).toHaveBeenCalledTimes(2);
  });

  it("runs again when the first attempt stopped before any write", async () => {
    list.mockRejectedValueOnce(new Error("socket hang up"));

    await confirm("unsent");

    expect(await confirm("unsent")).toEqual(SAVED);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it("does not resend a write that threw", async () => {
    const once = createConfirmedRuns()("threw");
    const execute = vi.fn().mockRejectedValue(new Error("boom"));

    await expect(once(INPUT, execute)).rejects.toThrow("boom");

    expect(await once(INPUT, execute)).toEqual({
      error: expect.stringMatching(/^Couldn't confirm/),
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("forgets a write after the retention window", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const once = createConfirmedRuns(1000)("old");
    const execute = vi.fn().mockResolvedValue(SAVED);

    await once(INPUT, execute);
    vi.advanceTimersByTime(1001);
    await once(INPUT, execute);
    vi.useRealTimers();

    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("does not share one user's actionId with another", async () => {
    await confirm("shared");
    await confirm("shared", INPUT, "user-2");

    expect(updateStatus).toHaveBeenCalledTimes(2);
  });
});
