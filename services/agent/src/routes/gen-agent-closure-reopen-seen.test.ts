import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { ClosureTargetV2, DateException } from "@mbe/types";
import { createAgentTools } from "./gen-agent-tools.js";
import { closureReadToken } from "./gen-agent-closure-support.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const NOW = new Date("2026-10-28T20:00:00Z");
const CLOSURE: DateException = {
  id: "c1",
  kind: "closed",
  startsOn: "2026-12-24",
  endsOn: "2026-12-26",
  source: "manual",
};
const EXTENDED: DateException = { ...CLOSURE, staffNote: "kitchen fire, closed longer" };
const TARGET: ClosureTargetV2 = { kind: "exception", exception: CLOSURE };

function configState(dateExceptions: unknown[], availabilityBlocks: unknown[] = []) {
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: [],
      weeklySchedules: [],
      weeklyScheduleServices: [],
      dateExceptions,
      availabilityBlocks,
      availabilityBlockTables: [],
    },
  };
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

describe("reopen_closure sends what the Host's conversation read (ADR-041 V2)", () => {
  const api = {
    availability: {
      getConfigV2: vi.fn(),
      listClosures: vi.fn(),
      reopenClosureV2: vi.fn(),
    },
  };
  const readAs = closureReadToken(TARGET);
  const input = {
    from: "2026-12-24",
    to: "2026-12-26",
    scope: "whole_venue",
    tellCancelledGuests: false,
    readAs,
  };

  function tools(confirmed: boolean, toolInput: Record<string, unknown> = input) {
    return createAgentTools(log, api as never, {
      venueId: "v1",
      ...(confirmed
        ? { confirmedAction: { actionId: "call-1", toolName: "reopen_closure", toolInput } }
        : {}),
    });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    vi.clearAllMocks();
    api.availability.getConfigV2.mockResolvedValue(configState([CLOSURE]));
    api.availability.listClosures.mockResolvedValue([]);
    api.availability.reopenClosureV2.mockResolvedValue({ version: 9, changeId: "ch2" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives each closure in list_closures a token for what it read", async () => {
    const result = (await tools(false).list_closures!.execute!({} as never, toolCtx)) as {
      closures: { readAs?: string }[];
    };

    expect(result.closures[0]?.readAs).toBe(readAs);
  });

  it("changes the token when the closure changes", () => {
    expect(closureReadToken({ kind: "exception", exception: EXTENDED })).not.toBe(readAs);
  });

  it("reopens with the ClosureTargetV2 it read as `seen`, when it is still what the Host read", async () => {
    const result = await tools(true).reopen_closure!.execute!(input as never, toolCtx);

    expect(api.availability.reopenClosureV2).toHaveBeenCalledWith(
      "v1",
      "c1",
      false,
      { maxRetries: 0 },
      TARGET
    );
    expect(result).toMatchObject({ reopened: true });
  });

  it("does not reopen a closure changed after the Host read it", async () => {
    api.availability.getConfigV2.mockResolvedValue(configState([EXTENDED]));

    const result = await tools(true).reopen_closure!.execute!(input as never, toolCtx);

    expect(api.availability.reopenClosureV2).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      refused: true,
      changed: true,
      error: expect.stringMatching(/changed since it was listed.*look again.*Nothing was changed/s),
    });
  });

  it("reports a version-conflict refusal as recoverable, and does not retry", async () => {
    api.availability.reopenClosureV2.mockRejectedValue(
      Object.assign(new Error("409"), {
        problemDetails: {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "changed",
          code: "version-conflict",
        },
      })
    );

    const result = await tools(true).reopen_closure!.execute!(input as never, toolCtx);

    expect(api.availability.reopenClosureV2).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      refused: true,
      changed: true,
      error: expect.stringMatching(/changed since it was listed.*look again.*Nothing was changed/s),
    });
  });

  it("is not callable without the token the Host's conversation read", () => {
    const schema = (
      tools(false).reopen_closure as unknown as {
        inputSchema: { safeParse: (v: unknown) => { success: boolean } };
      }
    ).inputSchema;

    const { readAs: _omitted, ...withoutToken } = input;

    expect(schema.safeParse(withoutToken).success).toBe(false);
    expect(schema.safeParse(input).success).toBe(true);
  });
});
