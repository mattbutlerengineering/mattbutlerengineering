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
    guests: {
      get: vi.fn(),
      search: vi.fn(),
      findOrCreate: vi.fn(),
      update: vi.fn(),
      addNote: vi.fn(),
      getLapsing: vi.fn(),
      sendWinBack: vi.fn(),
    },
    reservations: {
      list: vi.fn(),
    },
  };
}

/** What `ApiClientError` looks like to the tools: a status-bearing ProblemDetails. */
function problem(status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused.", ...extra },
  });
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

function guest(fields: Record<string, unknown>) {
  return {
    id: "g1",
    venueId: "v1",
    name: "Ana Lopez",
    email: "ana@example.com",
    phone: "+15555550100",
    notes: null,
    visitCount: 4,
    tags: ["regular"],
    dietaryRestrictions: null,
    ...fields,
  };
}

describe("guest chat tools", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    log = createMockLogger();
    api = createMockApiClient();
    api.guests.search.mockResolvedValue({ data: [guest({})] });
    api.guests.getLapsing.mockResolvedValue([
      {
        guestId: "g7",
        name: "Sam Park",
        email: "sam@example.com",
        phone: null,
        communicationPreference: "both",
        avgFrequencyDays: 14,
        daysSinceLastVisit: 60,
        daysOverdue: 46,
        lastWinBackAt: null,
      },
    ]);
  });

  function run(toolName: string, input: Record<string, unknown>) {
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    return tools[toolName]!.execute!(input as never, toolCtx);
  }

  describe("add_guest", () => {
    it("adds the guest to the selected venue, matching an existing profile by email or phone", async () => {
      api.guests.findOrCreate.mockResolvedValue(
        guest({ id: "g9", name: "Kim Lee", visitCount: 0 })
      );

      const result = await run("add_guest", {
        name: "Kim Lee",
        phone: "+15555550111",
        dietaryRestrictions: ["vegan"],
      });

      expect(api.guests.findOrCreate).toHaveBeenCalledWith({
        venueId: "v1",
        name: "Kim Lee",
        phone: "+15555550111",
        dietaryRestrictions: ["vegan"],
      });
      expect(result).toMatchObject({ saved: true, guest: { name: "Kim Lee", visitCount: 0 } });
      expect(JSON.stringify(result)).not.toContain("example.com");
    });
  });

  it("add_guest says so when the contact already belongs to another guest (#14821)", async () => {
    api.guests.findOrCreate.mockResolvedValue(guest({ id: "g2", name: "Bob Smith" }));

    const result = await run("add_guest", { name: "Ana Smith", phone: "+15555550111" });

    expect(result).toMatchObject({
      alreadyOnFile: true,
      unchanged: true,
      guest: { name: "Bob Smith" },
      note: expect.stringContaining("Ana Smith"),
    });
    expect(result).not.toHaveProperty("saved");
  });

  describe("add_guest needs a way to reach the guest", () => {
    // The server refuses a guest with neither: catch it before the user is asked to confirm.
    it("rejects a guest with neither phone nor email before anything is confirmed", () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const schema = tools.add_guest!.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      };

      expect(schema.safeParse({ name: "Kim Lee" }).success).toBe(false);
      expect(schema.safeParse({ name: "Kim Lee", email: "kim@example.com" }).success).toBe(true);
    });
  });

  describe("update_guest", () => {
    it("replaces the profile notes when asked", async () => {
      api.guests.update.mockResolvedValue(guest({ notes: "Prefers the window" }));

      await run("update_guest", { guest: "Ana Lopez", notes: "Prefers the window" });

      expect(api.guests.update).toHaveBeenCalledWith("g1", { notes: "Prefers the window" });
    });

    it("adds and removes tags against the guest's current ones", async () => {
      api.guests.search.mockResolvedValue({ data: [guest({ tags: ["regular", "patio"] })] });
      api.guests.update.mockResolvedValue(guest({ tags: ["regular", "vip"] }));

      const result = await run("update_guest", {
        guest: "ana lopez",
        addTags: ["vip"],
        removeTags: ["patio"],
      });

      expect(api.guests.search).toHaveBeenCalledWith({ venueId: "v1", query: "ana lopez" });
      expect(api.guests.update).toHaveBeenCalledWith("g1", { tags: ["regular", "vip"] });
      expect(result).toMatchObject({ updated: true, guest: { name: "Ana Lopez" } });
    });

    it("replaces dietary restrictions and contact details when given", async () => {
      api.guests.update.mockResolvedValue(guest({}));

      await run("update_guest", {
        guest: "Ana Lopez",
        dietaryRestrictions: ["gluten-free"],
        phone: "+15555550222",
      });

      expect(api.guests.update).toHaveBeenCalledWith("g1", {
        dietaryRestrictions: ["gluten-free"],
        phone: "+15555550222",
      });
    });

    it("rejects an update that changes nothing before anything is confirmed", () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const schema = tools.update_guest!.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      };

      expect(schema.safeParse({ guest: "Ana Lopez" }).success).toBe(false);
      expect(schema.safeParse({ guest: "Ana Lopez", addTags: ["vip"] }).success).toBe(true);
    });

    it("asks which guest when two share the name", async () => {
      api.guests.search.mockResolvedValue({
        data: [guest({}), guest({ id: "g2", phone: "+15555550999", email: null })],
      });

      const result = await run("update_guest", { guest: "Ana Lopez", addTags: ["vip"] });

      expect(result).toMatchObject({ error: expect.stringMatching(/phone or email/i) });
      expect(api.guests.update).not.toHaveBeenCalled();
    });

    it("tells two guests apart by phone or email", async () => {
      api.guests.search.mockResolvedValue({
        data: [guest({}), guest({ id: "g2", phone: "+15555550999", email: null })],
      });
      api.guests.update.mockResolvedValue(guest({ id: "g2" }));

      await run("update_guest", { guest: "Ana Lopez", contact: "+15555550999", addTags: ["vip"] });

      expect(api.guests.update).toHaveBeenCalledWith("g2", { tags: ["regular", "vip"] });
    });

    it.each(["(555) 555-0999", "0999", "ZED@example.com"])(
      "tells two guests with one name apart by the contact typed as %s (#14592)",
      async (contact) => {
        api.guests.search.mockResolvedValue({
          data: [guest({}), guest({ id: "g2", phone: "+15555550999", email: "zed@example.com" })],
        });
        api.guests.update.mockResolvedValue(guest({ id: "g2" }));

        await run("update_guest", { guest: "Ana Lopez", contact, addTags: ["vip"] });

        expect(api.guests.update).toHaveBeenCalledWith("g2", { tags: ["regular", "vip"] });
      }
    );

    it.each([
      ["without its accents", "Jose Nunez", [{ id: "g3", name: "José Núñez" }]],
      [
        "exactly, beside one that differs by accents",
        "José Núñez",
        [
          { id: "g2", name: "Jose Nunez" },
          { id: "g3", name: "José Núñez" },
        ],
      ],
    ])("finds a guest whose name is typed %s (#14592)", async (_label, typed, found) => {
      api.guests.search.mockResolvedValue({ data: found.map(guest) });
      api.guests.update.mockResolvedValue(guest({ id: "g3" }));

      await run("update_guest", { guest: typed, addTags: ["vip"] });

      expect(api.guests.update).toHaveBeenCalledWith("g3", expect.anything());
    });

    it("refuses a guest that isn't found rather than creating one", async () => {
      api.guests.search.mockResolvedValue({ data: [] });

      const result = await run("update_guest", { guest: "Nobody", addTags: ["vip"] });

      expect(result).toMatchObject({ error: expect.stringContaining("Nobody") });
      expect(api.guests.update).not.toHaveBeenCalled();
    });
  });

  describe("add_guest_note", () => {
    it("adds a staff note to the guest's profile", async () => {
      api.guests.addNote.mockResolvedValue(guest({}));

      const result = await run("add_guest_note", { guest: "Ana Lopez", text: "Prefers booth 4" });

      expect(api.guests.addNote).toHaveBeenCalledWith("g1", "Prefers booth 4");
      expect(result).toMatchObject({ noted: true });
    });
  });

  describe("list_lapsing_guests", () => {
    it("lists guests overdue for a visit without their contact details", async () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.list_lapsing_guests!.execute!({} as never, toolCtx);

      expect(api.guests.getLapsing).toHaveBeenCalledWith("v1");
      expect(result).toEqual({
        guests: [
          {
            name: "Sam Park",
            daysSinceLastVisit: 60,
            daysOverdue: 46,
            lastWinBackAt: null,
            winBackAttemptedAt: null,
          },
        ],
      });
    });

    it("returns the last confirmed win-back and any unconfirmed attempt, apart (#8041)", async () => {
      api.guests.getLapsing.mockResolvedValue([
        {
          guestId: "g7",
          name: "Sam Park",
          email: null,
          phone: null,
          communicationPreference: "both",
          avgFrequencyDays: 14,
          daysSinceLastVisit: 60,
          daysOverdue: 46,
          lastWinBackAt: "2026-10-30T01:00:00.000Z",
          winBackAttemptedAt: "2026-10-31T01:00:00.000Z",
        },
      ]);
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/New_York",
      });

      const result = await tools.list_lapsing_guests!.execute!({} as never, toolCtx);

      expect(result).toMatchObject({
        guests: [
          {
            name: "Sam Park",
            // The venue's own days: both fell on the evening before in New York.
            lastWinBackAt: "2026-10-29",
            winBackAttemptedAt: "2026-10-30",
          },
        ],
      });
    });

    it("says the user can't see lapsing guests on a 403, rather than to try again", async () => {
      api.guests.getLapsing.mockRejectedValue(problem(403));
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.list_lapsing_guests!.execute!({} as never, toolCtx);

      expect(result).toEqual({
        refused: true,
        error: "The user doesn't have permission to see lapsing guests.",
      });
    });
  });

  describe("guest details stay out of the logs", () => {
    it.each([
      ["add_guest", "findOrCreate", { name: "Kim Lee", phone: "+15555550111" }],
      ["update_guest", "update", { guest: "Ana Lopez", addTags: ["vip"] }],
      ["add_guest_note", "addNote", { guest: "Ana Lopez", text: "Prefers booth 4" }],
    ] as const)(
      "%s logs status and code, not a refusal's echo of them",
      async (tool, fn, input) => {
        api.guests[fn].mockRejectedValue(
          problem(409, { code: "conflict", detail: "Kim Lee, +15555550111 already exists" })
        );

        await run(tool, input);

        const logged = JSON.stringify(vi.mocked(log.error).mock.calls);
        expect(logged).not.toMatch(/Kim Lee|5550111/);
        expect(logged).toContain("conflict");
      }
    );
  });

  describe("a write the server never answered (#8035)", () => {
    const NO_ANSWER = [
      ["a 502", () => problem(502)],
      ["a timeout", () => new DOMException("The operation timed out.", "TimeoutError")],
      ["a lost response", () => new TypeError("fetch failed")],
    ] as const;

    describe.each(NO_ANSWER)("after %s", (_name, failure) => {
      it.each([
        ["add_guest", "findOrCreate", { name: "Kim Lee", phone: "+15555550111" }],
        ["update_guest", "update", { guest: "Ana Lopez", addTags: ["vip"] }],
        ["add_guest_note", "addNote", { guest: "Ana Lopez", text: "Prefers booth 4" }],
      ] as const)(
        "%s may have saved: says to check search_guests first",
        async (tool, fn, input) => {
          api.guests[fn].mockRejectedValue(failure());

          const result = await run(tool, input);

          expect(result).toMatchObject({
            error: expect.stringMatching(/Couldn't confirm.*search_guests before trying again/),
          });
          expect(JSON.stringify(result)).not.toMatch(/Nothing was changed/);
        }
      );

      it("send_win_back may have reached the guest: never invites a blind resend", async () => {
        api.guests.sendWinBack.mockRejectedValue(failure());

        const result = await run("send_win_back", { guest: "Sam Park" });

        expect(result).toMatchObject({
          error: expect.stringMatching(
            /Couldn't confirm.*Sam Park.*list_lapsing_guests.*lastWinBackAt.*winBackAttemptedAt.*may not have gone out/
          ),
        });
        const words = JSON.stringify(result);
        expect(words).not.toMatch(/Nothing was changed/);
        expect(words).not.toMatch(/try again/i);
        expect(api.guests.sendWinBack).toHaveBeenCalledTimes(1);
      });
    });

    it("relays a 409 cooldown refusal by its detail (#8041)", async () => {
      api.guests.sendWinBack.mockRejectedValue(
        problem(409, {
          detail:
            "Sam Park was already sent a win-back message on 2026-10-30. Nothing was sent now.",
        })
      );

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({
        refused: true,
        error: expect.stringMatching(/already sent a win-back/),
      });
    });

    it("relays the provider-rejected 424 as a refusal: nothing went out, a retry is allowed (#8041)", async () => {
      api.guests.sendWinBack.mockRejectedValue(
        problem(424, {
          detail:
            "The email provider rejected the win-back message to Sam Park. Nothing was sent. You can try again.",
        })
      );

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({
        refused: true,
        error: expect.stringMatching(/rejected.*Nothing was sent.*try again/),
      });
    });

    it("still says nothing changed on a definite refusal", async () => {
      api.guests.sendWinBack.mockRejectedValue(problem(404));

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toEqual({
        refused: true,
        error: "Refused. Nothing was changed.",
        outcome: "refused",
      });
    });

    it("still says no message went when the read before the send fails", async () => {
      api.guests.getLapsing.mockRejectedValue(problem(502));

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({ error: expect.stringMatching(/Nothing was changed/) });
      expect(api.guests.sendWinBack).not.toHaveBeenCalled();
    });
  });

  describe("send_win_back", () => {
    it("sends the win-back message to a lapsing guest", async () => {
      api.guests.sendWinBack.mockResolvedValue({ sent: true });

      const result = await run("send_win_back", { guest: "sam park" });

      expect(api.guests.sendWinBack).toHaveBeenCalledWith("g7");
      expect(result).toMatchObject({ sent: true, guest: "Sam Park" });
    });

    it("refuses a guest who isn't lapsing", async () => {
      const result = await run("send_win_back", { guest: "Ana Lopez" });

      expect(result).toMatchObject({ error: expect.stringContaining("Ana Lopez") });
      expect(api.guests.sendWinBack).not.toHaveBeenCalled();
    });

    it("says so when the message wasn't sent", async () => {
      api.guests.sendWinBack.mockResolvedValue({ sent: false });

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({ sent: false });
    });

    // The chat shows a saved card for any result without a string `error`.
    it("reports an unsent message as an error, so no saved card shows", async () => {
      api.guests.sendWinBack.mockResolvedValue({ sent: false });

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({ error: expect.stringMatching(/wasn't sent/) });
    });

    it("confirmed twice in one request sends once", async () => {
      api.guests.sendWinBack.mockResolvedValue({ sent: true });
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        confirmedAction: {
          actionId: "call-1",
          toolName: "send_win_back",
          toolInput: { guest: "Sam Park" },
        },
      });
      const call = () => tools.send_win_back!.execute!({ guest: "Sam Park" } as never, toolCtx);

      await call();
      const second = await call();

      expect(api.guests.sendWinBack).toHaveBeenCalledTimes(1);
      expect(second).toMatchObject({ error: expect.any(String) });
    });

    it.each([
      ["a send the provider confirmed", { lastWinBackAt: new Date().toISOString() }],
      ["an attempt that may not have gone out", { winBackAttemptedAt: new Date().toISOString() }],
    ])("confirmed again in a later request after %s sends nothing", async (_name, recorded) => {
      api.guests.getLapsing.mockResolvedValue([
        { ...(await api.guests.getLapsing()).at(0), ...recorded },
      ]);

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(api.guests.sendWinBack).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/already/i) });
    });

    it("sends again once the last win-back is over a week old", async () => {
      api.guests.sendWinBack.mockResolvedValue({ sent: true });
      api.guests.getLapsing.mockResolvedValue([
        {
          ...(await api.guests.getLapsing()).at(0),
          lastWinBackAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
        },
      ]);

      await run("send_win_back", { guest: "Sam Park" });

      expect(api.guests.sendWinBack).toHaveBeenCalledWith("g7");
    });
  });

  describe("guest records the chat must not guess or cross venues for", () => {
    it.each([
      ["update_guest", { guest: "Ana Lopez", addTags: ["vip"] }],
      ["add_guest_note", { guest: "Ana Lopez", text: "Booth 4" }],
    ])("%s with several name matches writes nothing", async (toolName, input) => {
      api.guests.search.mockResolvedValue({
        data: [guest({ id: "g1" }), guest({ id: "g2", email: "other@example.com" })],
      });

      const result = await run(toolName, input);

      expect(result).toMatchObject({ error: expect.stringMatching(/2 guests are called/) });
      expect(api.guests.update).not.toHaveBeenCalled();
      expect(api.guests.addNote).not.toHaveBeenCalled();
    });

    it.each([
      ["update_guest", { guest: "Ana Lopez", addTags: ["vip"] }],
      ["add_guest_note", { guest: "Ana Lopez", text: "Booth 4" }],
    ])("%s refuses a record from another venue and writes nothing", async (toolName, input) => {
      api.guests.search.mockResolvedValue({ data: [guest({ venueId: "v2" })] });

      const result = await run(toolName, input);

      expect(result).toMatchObject({ error: expect.stringMatching(/No guest called Ana Lopez/) });
      expect(api.guests.update).not.toHaveBeenCalled();
      expect(api.guests.addNote).not.toHaveBeenCalled();
    });

    it("send_win_back refuses a guest not on this venue's lapsing list", async () => {
      api.guests.getLapsing.mockResolvedValue([]);

      const result = await run("send_win_back", { guest: "Sam Park" });

      expect(result).toMatchObject({ error: expect.stringMatching(/isn't on the lapsing/) });
      expect(api.guests.sendWinBack).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ["add_guest", { name: "Kim Lee", phone: "+15555550111" }],
    ["update_guest", { guest: "Ana Lopez", addTags: ["vip"] }],
    ["add_guest_note", { guest: "Ana Lopez", text: "Prefers booth 4" }],
    ["send_win_back", { guest: "Sam Park" }],
  ])("%s", (toolName, input) => {
    it("holds the change for the user's confirmation", async () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools[toolName]!.execute!(input as never, toolCtx);

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.guests.findOrCreate).not.toHaveBeenCalled();
      expect(api.guests.update).not.toHaveBeenCalled();
      expect(api.guests.addNote).not.toHaveBeenCalled();
      expect(api.guests.sendWinBack).not.toHaveBeenCalled();
    });

    it("needs a selected venue", async () => {
      const tools = createAgentTools(log, api as never, {
        confirmedAction: { actionId: "call-1", toolName, toolInput: input },
      });

      const result = await tools[toolName]!.execute!(input as never, toolCtx);

      expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
    });

    it("passes on a 403 in plain words", async () => {
      for (const fn of Object.values(api.guests)) fn.mockRejectedValue(problem(403));

      const result = await run(toolName, input);

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/i) });
    });
  });

  describe("get_guest_dossier (#12945)", () => {
    const richGuest = guest({
      id: "g1",
      venueId: "v1",
      name: "Ana Lopez",
      visitCount: 8,
      noShowCount: 1,
      riskScore: "trusted",
      lastVisit: "2026-11-01T18:00:00.000Z",
      tags: ["VIP", "Wine"],
      dietaryRestrictions: ["gluten-free"],
      notes: "Prefers corner booth",
      staffNotes: [{ text: "Celebrated anniversary in Oct", createdBy: "u1", createdAt: "" }],
    });

    const reservations = [
      {
        id: "res-upcoming",
        venueId: "v1",
        guestId: "g1",
        guestName: "Ana Lopez",
        date: "2099-05-10",
        startTime: "2099-05-10T19:00:00.000Z",
        partySize: 4,
        status: "CONFIRMED",
        occasion: "Birthday",
        notes: "Window seat",
        table: { name: "Booth 2" },
      },
      {
        id: "res-past",
        venueId: "v1",
        guestId: "g1",
        guestName: "Ana Lopez",
        date: "2025-10-01",
        startTime: "2025-10-01T19:00:00.000Z",
        partySize: 2,
        status: "COMPLETED",
      },
    ];

    function runDossier(
      input: Record<string, unknown>,
      opts: { venueId?: string; timeZone?: string; locale?: string } = {
        venueId: "v1",
        timeZone: "UTC",
        locale: "en-US",
      }
    ) {
      const tools = createAgentTools(log, api as never, opts);
      return tools.get_guest_dossier!.execute!(input as never, toolCtx);
    }

    it("gives the last visit as the venue's own date, not the UTC one (#15062)", async () => {
      api.guests.get.mockResolvedValue({ ...richGuest, lastVisit: "2026-11-13T01:00:00.000Z" });
      api.reservations.list.mockResolvedValue({ data: [] });

      const result = await runDossier(
        { guestId: "g1" },
        { venueId: "v1", timeZone: "America/New_York" }
      );

      expect(result).toMatchObject({ guest: { stats: { lastVisit: "2026-11-12" } } });
    });

    it("loads profile, notes/allergies, stats, and reservations in parallel by guestId without exposing contact PII", async () => {
      api.guests.get.mockResolvedValue(richGuest);
      api.reservations.list.mockResolvedValue({ data: reservations });

      const result = (await runDossier({ guestId: "g1" })) as Record<string, unknown>;

      expect(api.guests.get).toHaveBeenCalledWith("g1");
      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "v1",
        guestId: "g1",
        limit: 25,
      });
      expect(result).toMatchObject({
        guest: {
          id: "g1",
          name: "Ana Lopez",
          tags: ["VIP", "Wine"],
          dietaryRestrictions: ["gluten-free"],
          notes: "Prefers corner booth",
          staffNotes: ["Celebrated anniversary in Oct"],
          stats: {
            visitCount: 8,
            noShowCount: 1,
            riskScore: "trusted",
            lastVisit: "2026-11-01",
          },
        },
        upcomingReservations: [
          expect.objectContaining({ id: "res-upcoming", partySize: 4, status: "CONFIRMED" }),
        ],
        recentReservations: [
          expect.objectContaining({ id: "res-past", partySize: 2, status: "COMPLETED" }),
        ],
      });
      // Never returns email or phone.
      expect(JSON.stringify(result)).not.toContain("ana@example.com");
      expect(JSON.stringify(result)).not.toContain("+15555550100");
    });

    it("enforces venue isolation and returns not found when guestId belongs to another venue", async () => {
      api.guests.get.mockResolvedValue({ ...richGuest, venueId: "v-other" });
      api.reservations.list.mockResolvedValue({ data: reservations });

      const result = await runDossier({ guestId: "g1" });

      expect(result).toEqual({ error: "No guest was found." });
    });

    it("resolves by guestName and degrades gracefully when reservations fail", async () => {
      api.guests.search.mockResolvedValue({ data: [richGuest] });
      api.guests.get.mockResolvedValue(richGuest);
      api.reservations.list.mockRejectedValue(new Error("reservations down"));

      const result = (await runDossier({ guestName: "Ana Lopez" })) as Record<string, unknown>;

      expect(api.guests.search).toHaveBeenCalledWith({ venueId: "v1", query: "Ana Lopez" });
      expect(result).toMatchObject({
        guest: { id: "g1", name: "Ana Lopez" },
        unavailable: ["reservations"],
      });
      expect(result).not.toHaveProperty("upcomingReservations");
    });

    it("asks for disambiguation when multiple guests share a name without leaking contact details", async () => {
      api.guests.search.mockResolvedValue({
        data: [
          guest({ id: "g1", name: "Ana Lopez", email: "a1@example.com" }),
          guest({ id: "g2", name: "Ana Lopez", email: "a2@example.com" }),
        ],
      });

      const result = await runDossier({ guestName: "Ana Lopez" });

      expect(result).toMatchObject({ error: expect.stringMatching(/2 guests/i) });
      expect(JSON.stringify(result)).not.toContain("a1@example.com");
      expect(JSON.stringify(result)).not.toContain("a2@example.com");
    });

    it("requires a selected venue", async () => {
      const result = await runDossier({ guestId: "g1" }, {});
      expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
      expect(api.guests.get).not.toHaveBeenCalled();
    });
  });
});
