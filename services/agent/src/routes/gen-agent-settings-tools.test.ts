import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";

function createMockLogger(): FastifyBaseLogger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: vi.fn(),
    silent: vi.fn(),
    level: "info",
  } as unknown as FastifyBaseLogger;
}

function createMockApiClient() {
  return {
    venues: { get: vi.fn(), update: vi.fn() },
  };
}

function problem(status: number) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused." },
  });
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

const VENUE = {
  id: "v1",
  name: "Sorrel",
  slug: "sorrel",
  settings: {
    maxPartySize: 6,
    phone: "+15555550100",
    defaultReservationDuration: 90,
    requirePhone: true,
    requireEmail: false,
    confirmationEmailEnabled: true,
    reminderEmailEnabled: true,
    tonightNote: "Live jazz",
    profile: { type: "casual", cuisines: ["american"], website: null, description: "A spot" },
  },
};

describe("venue settings and profile chat tools", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    log = createMockLogger();
    api = createMockApiClient();
    api.venues.get.mockResolvedValue(VENUE);
    api.venues.update.mockResolvedValue(VENUE);
  });

  function readTools() {
    return createAgentTools(log, api as never, { venueId: "v1" });
  }

  function run(toolName: string, input: Record<string, unknown>) {
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    return tools[toolName]!.execute!(input as never, toolCtx);
  }

  describe("get_venue_settings", () => {
    it("reads the venue's name, settings and profile", async () => {
      const result = await readTools().get_venue_settings!.execute!({} as never, toolCtx);

      expect(api.venues.get).toHaveBeenCalledWith("v1");
      expect(result).toMatchObject({
        name: "Sorrel",
        settings: { maxPartySize: 6, requirePhone: true, requireEmail: false },
        profile: { type: "casual", cuisines: ["american"], website: null },
      });
    });

    it("reports a setting that was never configured as null, not missing", async () => {
      api.venues.get.mockResolvedValue({ id: "v1", name: "Sorrel", slug: "sorrel", settings: {} });

      const result = await readTools().get_venue_settings!.execute!({} as never, toolCtx);

      expect(result).toMatchObject({
        settings: { maxPartySize: null, phone: null },
        profile: { type: null, website: null },
      });
    });

    it("asks for a venue when none is selected", async () => {
      const tools = createAgentTools(log, api as never, {});

      const result = await tools.get_venue_settings!.execute!({} as never, toolCtx);

      expect(result).toMatchObject({ error: expect.stringMatching(/No venue/) });
      expect(api.venues.get).not.toHaveBeenCalled();
    });

    it("says the user lacks permission on a 403", async () => {
      api.venues.get.mockRejectedValue(problem(403));

      const result = await readTools().get_venue_settings!.execute!({} as never, toolCtx);

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/) });
    });
  });

  describe("update_venue_settings", () => {
    it("changes only the named fields, leaving the rest of settings untouched", async () => {
      const result = await run("update_venue_settings", { maxPartySize: 10 });

      expect(api.venues.update).toHaveBeenCalledWith("v1", {
        settings: { ...VENUE.settings, maxPartySize: 10 },
      });
      expect(result).toMatchObject({ updated: true, changed: { maxPartySize: 10 } });
    });

    it("clears a setting when given null", async () => {
      await run("update_venue_settings", { phone: null });

      const sent = api.venues.update.mock.calls[0]![1] as { settings: Record<string, unknown> };
      expect(sent.settings).not.toHaveProperty("phone");
      expect(sent.settings["maxPartySize"]).toBe(6);
    });

    it("reports the previous values so the change can be undone", async () => {
      const result = await run("update_venue_settings", {
        requirePhone: false,
        requireEmail: true,
      });

      expect(result).toMatchObject({
        previous: { requirePhone: true, requireEmail: false },
      });
    });

    it("naming nothing changes nothing and does not call the API", async () => {
      const result = await run("update_venue_settings", {});

      expect(result).toMatchObject({ error: expect.stringMatching(/Nothing/) });
      expect(api.venues.update).not.toHaveBeenCalled();
      expect(api.venues.get).not.toHaveBeenCalled();
    });

    it("caps maxPartySize at the booking rules' largest-party limit", () => {
      const schema = readTools().update_venue_settings!.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      };

      expect(schema.safeParse({ maxPartySize: 100 }).success).toBe(true);
      expect(schema.safeParse({ maxPartySize: 101 }).success).toBe(false);
    });

    it("says the user lacks permission on a 403 without claiming nothing changed", async () => {
      api.venues.update.mockRejectedValue(problem(403));

      const result = await run("update_venue_settings", { maxPartySize: 10 });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/) });
      expect(result).not.toHaveProperty("notExecuted");
    });

    it("fails without calling the API when the read before the write fails", async () => {
      api.venues.get.mockRejectedValue(new Error("network down"));

      const result = await run("update_venue_settings", { maxPartySize: 10 });

      expect(result).toMatchObject({ error: expect.stringMatching(/Couldn't change/) });
      expect(api.venues.update).not.toHaveBeenCalled();
    });
  });

  describe("update_venue_profile", () => {
    it("changes the name without touching the profile settings", async () => {
      await run("update_venue_profile", { name: "Sorrel & Vine" });

      expect(api.venues.update).toHaveBeenCalledWith("v1", { name: "Sorrel & Vine" });
    });

    it("changes only the named profile fields, leaving the rest and the name untouched", async () => {
      const result = await run("update_venue_profile", { website: "https://example.com" });

      expect(api.venues.update).toHaveBeenCalledWith("v1", {
        settings: {
          ...VENUE.settings,
          profile: { ...VENUE.settings.profile, website: "https://example.com" },
        },
      });
      expect(result).toMatchObject({ changed: { website: "https://example.com" } });
      expect(result).not.toHaveProperty("name");
    });

    it("clears a profile field when given null", async () => {
      await run("update_venue_profile", { description: null });

      const sent = api.venues.update.mock.calls[0]![1] as {
        settings: { profile: Record<string, unknown> };
      };
      expect(sent.settings.profile).not.toHaveProperty("description");
      expect(sent.settings.profile["type"]).toBe("casual");
    });

    it("reports the previous profile values so the change can be undone", async () => {
      const result = await run("update_venue_profile", { type: "fine_dining" });

      expect(result).toMatchObject({ previous: { type: "casual" } });
    });

    it("naming nothing changes nothing and does not call the API", async () => {
      const result = await run("update_venue_profile", {});

      expect(result).toMatchObject({ error: expect.stringMatching(/Nothing/) });
      expect(api.venues.update).not.toHaveBeenCalled();
      expect(api.venues.get).not.toHaveBeenCalled();
    });

    it("says the user lacks permission on a 403 without claiming nothing changed", async () => {
      api.venues.update.mockRejectedValue(problem(403));

      const result = await run("update_venue_profile", { type: "bar" });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/) });
      expect(result).not.toHaveProperty("notExecuted");
    });
  });
});
