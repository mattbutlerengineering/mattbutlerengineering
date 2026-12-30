import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { NOT_EXECUTED } from "./gen-tool-support.js";
import { fakeUpdateWithWarning } from "./update-with-warning.test-helper.js";

/** The typed write outcome on the four reservation write tools (#11677). */

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

function createMockApiClient() {
  return {
    availability: { stayMinutes: vi.fn() },
    venues: { get: vi.fn() },
    reservations: {
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithWarning: fakeUpdateWithWarning(),
      walkIn: vi.fn(),
    },
    tables: { list: vi.fn(), updateStatus: vi.fn() },
  };
}

function problem(status: number, detail = "Refused.") {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail },
  });
}

const timedOut = () => new DOMException("The operation timed out.", "TimeoutError");

const booking = {
  id: "r1",
  venueId: "v1",
  startTime: "2026-05-18T19:00:00.000Z",
  endTime: "2026-05-18T21:00:00.000Z",
  partySize: 2,
  tableId: "t1",
  notes: null,
};

const CASES = [
  {
    name: "create_reservation",
    input: {
      guestName: "Smith",
      date: "2026-05-18",
      startTime: "19:00",
      endTime: "21:00",
      partySize: 4,
      tableId: "t1",
    },
    write: (api: ReturnType<typeof createMockApiClient>) => api.reservations.create,
  },
  {
    name: "modify_reservation",
    input: { reservationId: "r1", partySize: 4 },
    write: (api: ReturnType<typeof createMockApiClient>) => api.reservations.update,
  },
  {
    name: "seat_walk_in",
    input: { partySize: 2, tableId: "t1" },
    write: (api: ReturnType<typeof createMockApiClient>) => api.reservations.walkIn,
  },
  {
    name: "update_table_status",
    input: { table: "5", status: "DIRTY" },
    write: (api: ReturnType<typeof createMockApiClient>) => api.tables.updateStatus,
  },
] as const;

describe.each(CASES)("$name outcome", ({ name, input, write }) => {
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    api = createMockApiClient();
    api.reservations.get.mockResolvedValue(booking);
    api.tables.list.mockResolvedValue({ data: [{ id: "t1", tableNumber: "5", name: null }] });
  });

  /** Runs the confirmed tool through the gate, which strips the not-executed marker. */
  async function run(venueId: string | undefined = "v1") {
    const tools = createAgentTools(log, api as never, {
      venueId,
      confirmedAction: { actionId: "call-1", toolName: name, toolInput: input },
    });
    const result = await tools[name]!.execute!(input as never, toolCtx);
    expect(result).not.toHaveProperty(NOT_EXECUTED);
    return result as Record<string, unknown>;
  }

  it("is saved when the write goes through", async () => {
    write(api).mockResolvedValue({ id: "x1" });

    const result = await run();

    expect(result.outcome).toBe("saved");
    expect(result).not.toHaveProperty("error");
  });

  it("is refused when the server refuses the write", async () => {
    write(api).mockRejectedValue(problem(409, "Table is taken."));

    const result = await run();

    expect(result).toMatchObject({ outcome: "refused", refused: true });
    expect(result.error).toContain("Table is taken.");
  });

  it("is unsure when the write is never answered", async () => {
    write(api).mockRejectedValue(timedOut());

    expect(await run()).toMatchObject({ outcome: "unsure", unsure: true });
  });

  it("is not-executed when it returns before any write", async () => {
    const result = await run("");

    expect(result).toMatchObject({ outcome: "not-executed", error: expect.any(String) });
    expect(write(api)).not.toHaveBeenCalled();
  });
});

describe("create_reservation outcome beyond the shared cases", () => {
  const { name, input } = CASES[0];

  async function run(api: ReturnType<typeof createMockApiClient>, toolInput: object) {
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      confirmedAction: {
        actionId: "call-1",
        toolName: name,
        toolInput: toolInput as Record<string, unknown>,
      },
    });
    return tools[name]!.execute!(toolInput as never, toolCtx);
  }

  it("types a 400 for our own request as refused, not saved, with no refused flag", async () => {
    const api = createMockApiClient();
    api.reservations.create.mockRejectedValue(problem(400, "body/startTime invalid"));

    expect(await run(api, input)).toEqual({
      outcome: "refused",
      error: "Failed to create reservation: body/startTime invalid",
    });
  });

  it("is not-executed when the stay length can't be read", async () => {
    const api = createMockApiClient();
    api.availability.stayMinutes.mockRejectedValue(timedOut());

    expect(await run(api, { ...input, endTime: undefined })).toMatchObject({
      outcome: "not-executed",
    });
    expect(api.reservations.create).not.toHaveBeenCalled();
  });
});
