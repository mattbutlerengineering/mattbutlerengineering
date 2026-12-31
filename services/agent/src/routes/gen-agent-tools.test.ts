import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { CreateReservationBodySchema } from "@mbe/types";
import { createAgentTools, localToInstant } from "./gen-agent-tools.js";
import { createMemoryUndoTokenStore } from "../lib/gen-undo-store.js";
import { fakeUpdateWithWarning } from "./update-with-warning.test-helper.js";

/** Every write outside the v1 availability set reports that it cannot be undone (#12049). */
const NOT_UNDOABLE = { undoable: false, reason: expect.any(String) };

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
    availability: {
      getVenueAvailability: vi.fn(),
      stayMinutes: vi.fn(),
    },
    venues: {
      get: vi.fn(),
    },
    reservations: {
      list: vi.fn(),
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithWarning: fakeUpdateWithWarning(),
      cancel: vi.fn(),
      walkIn: vi.fn(),
    },
    guests: {
      search: vi.fn(),
    },
    tables: {
      list: vi.fn(),
      get: vi.fn(),
      updateStatus: vi.fn(),
    },
  };
}

describe("createAgentTools", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    log = createMockLogger();
    api = createMockApiClient();
    vi.clearAllMocks();
  });

  const toolCtx = {
    toolCallId: "call-1",
    messages: [],
    abortSignal: undefined as never,
    context: undefined as never,
  };

  /** Write tools only execute a user-confirmed action; build tools with that confirmation. */
  function createConfirmedTools(
    toolName: string,
    toolInput: Record<string, unknown>,
    timeZone?: string
  ) {
    return createAgentTools(log, api as never, {
      venueId: "v1",
      ...(timeZone ? { timeZone } : {}),
      confirmedAction: { actionId: "call-1", toolName, toolInput },
    });
  }

  describe("check_availability", () => {
    beforeEach(() => {
      api.venues.get.mockResolvedValue({ id: "v1", slug: "joes-bistro" });
    });

    function checkAvailability(input = { date: "2026-10-29", partySize: 2 }) {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      return tools.check_availability!.execute!(input, toolCtx);
    }

    it("asks the signed-in availability endpoint for the venue id", async () => {
      const mockSlots = [
        { time: "18:00", available: true },
        { time: "19:00", available: true },
      ];
      api.availability.getVenueAvailability.mockResolvedValue({ data: mockSlots });

      const result = await checkAvailability({ date: "2026-05-18", partySize: 4 });

      expect(api.venues.get).not.toHaveBeenCalled();
      expect(api.availability.getVenueAvailability).toHaveBeenCalledWith("v1", {
        date: "2026-05-18",
        partySize: 4,
      });
      expect(result).toEqual({ slots: mockSlots });
    });

    it("lists only the open slots, never the full ones", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({
        data: [
          { time: "18:00", available: true },
          { time: "19:00", available: false },
        ],
      });

      const result = await checkAvailability();

      expect(result).toEqual({ slots: [{ time: "18:00", available: true }] });
    });

    it("reports a closed date with the venue's message", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({
        data: [],
        closure: { message: "Closed for a private event" },
      });

      const result = await checkAvailability();

      expect(result).toEqual({
        slots: [],
        closed: true,
        closureMessage: "Closed for a private event",
        note: "The venue is closed on 2026-10-29 (Closed for a private event), so nothing can be booked. Say so rather than calling the day fully booked.",
      });
    });

    it("reports paused online booking with the message and phone", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({
        data: [],
        bookingPaused: { message: "Online booking is paused", phone: "555-0100" },
      });

      const result = await checkAvailability();

      expect(result).toMatchObject({
        slots: [],
        bookingPaused: { message: "Online booking is paused", phone: "555-0100" },
      });
      expect(result).not.toHaveProperty("closed");
    });

    it("says an empty online list is not the staff verdict, with no closure or pause", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({ data: [] });

      const result = await checkAvailability();

      expect(result).toEqual({
        slots: [],
        note: expect.stringMatching(/online list.*not the staff verdict.*check_booking_time/i),
      });
    });

    it("names the real reasons an online list can be empty and the tool that says which", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({ data: [] });

      const { note } = (await checkAvailability()) as { note: string };

      expect(note).toMatch(/phone-only service/i);
      expect(note).toMatch(/party.*larger.*online limit/i);
      expect(note).toMatch(/no table.*seats/i);
      expect(note).toMatch(/booking window/i);
      expect(note).toMatch(/full or at the pacing limit/i);
      expect(note).toMatch(/explain_availability/);
      expect(note).toMatch(/do not say the day is full/i);
    });

    it("reports availability unknown, never closed, on a 5xx", async () => {
      api.availability.getVenueAvailability.mockRejectedValue(new Error("503 Service Unavailable"));

      const result = await checkAvailability();

      expect(result).toEqual({
        unknown: true,
        error: expect.stringMatching(/couldn't check/i),
      });
      expect(result).not.toHaveProperty("closed");
      expect(log.error).toHaveBeenCalled();
    });

    it("reports availability unknown on a timeout", async () => {
      api.availability.getVenueAvailability.mockRejectedValue(
        new DOMException("The operation timed out.", "TimeoutError")
      );

      expect(await checkAvailability()).toMatchObject({ unknown: true });
    });
  });

  /** What `ApiClientError` looks like to the tools: a status-bearing ProblemDetails. */
  function problem(status: number, extra: Record<string, unknown> = {}) {
    return Object.assign(new Error(`${status} refused`), {
      problemDetails: {
        type: "about:blank",
        title: "Refused",
        status,
        detail: "Refused.",
        ...extra,
      },
    });
  }

  describe("check_availability error handling", () => {
    beforeEach(() => {
      api.venues.get.mockResolvedValue({ id: "v1", slug: "joes-bistro" });
    });

    it("names the online channel so the model does not read it as the staff verdict", async () => {
      api.availability.getVenueAvailability.mockResolvedValue({ data: [] });
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      expect(tools.check_availability!.description).toMatch(/online/i);
      expect(tools.check_availability!.description).toMatch(/check_booking_time/);
    });

    it("reports a 400 as a rejected request, not as 'couldn't check'", async () => {
      api.availability.getVenueAvailability.mockRejectedValue(
        problem(400, { detail: "partySize must be at least 1" })
      );
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.check_availability!.execute!(
        { date: "2026-10-29", partySize: 0 },
        toolCtx
      );

      expect(result).toEqual({ rejected: true, error: "partySize must be at least 1" });
      expect(result).not.toHaveProperty("unknown");
    });

    it("keeps the unknown fallback for a 5xx ProblemDetails", async () => {
      api.availability.getVenueAvailability.mockRejectedValue(problem(503));
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.check_availability!.execute!(
        { date: "2026-10-29", partySize: 2 },
        toolCtx
      );

      expect(result).toMatchObject({ unknown: true });
    });
  });

  describe("check_booking_time", () => {
    function checkBookingTime(input: Record<string, unknown> = {}) {
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/Los_Angeles",
      });
      return tools.check_booking_time!.execute!(
        { date: "2026-10-29", startTime: "19:00", partySize: 2, ...input },
        toolCtx
      );
    }

    beforeEach(() => {
      (api.availability as Record<string, unknown>).checkBooking = vi.fn();
      api.venues.get.mockResolvedValue({ id: "v1", slug: "joes-bistro", settings: null });
      api.availability.stayMinutes.mockResolvedValue(75);
    });

    it("sends the end the service's turn times give (#14745), so the check and create_reservation judge one stay", async () => {
      const checkBooking = vi.fn().mockResolvedValue({ kind: "ok" });
      (api.availability as Record<string, unknown>).checkBooking = checkBooking;
      api.availability.stayMinutes.mockResolvedValue(60);

      const result = await checkBookingTime();

      expect(checkBooking).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({
          start: "2026-10-30T02:00:00.000Z",
          end: "2026-10-30T03:00:00.000Z",
        })
      );
      expect(api.availability.stayMinutes).toHaveBeenCalledWith(
        "v1",
        "2026-10-30T02:00:00.000Z",
        2
      );
      expect(result).toMatchObject({
        judged: { date: "2026-10-29", startTime: "19:00", endTime: "20:00" },
      });
    });

    it("sends the end the user gave instead of an estimate", async () => {
      const checkBooking = vi.fn().mockResolvedValue({ kind: "ok" });
      (api.availability as Record<string, unknown>).checkBooking = checkBooking;

      await checkBookingTime({ endTime: "21:30" });

      expect(checkBooking).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({ end: "2026-10-30T04:30:00.000Z" })
      );
      expect(api.availability.stayMinutes).not.toHaveBeenCalled();
    });

    it("reports unknown when the venue's duration rules can't be read", async () => {
      api.availability.stayMinutes.mockRejectedValue(problem(502));

      expect(await checkBookingTime()).toMatchObject({ unknown: true });
    });

    it("asks the phone-channel gate, the one create_reservation is judged by", async () => {
      const checkBooking = vi.fn().mockResolvedValue({ kind: "ok" });
      (api.availability as Record<string, unknown>).checkBooking = checkBooking;

      const result = await checkBookingTime({ tableId: "t1" });

      expect(checkBooking).toHaveBeenCalledWith("v1", {
        start: "2026-10-30T02:00:00.000Z",
        end: "2026-10-30T03:15:00.000Z",
        partySize: 2,
        channel: "phone",
        tableId: "t1",
      });
      expect(result).toEqual({
        bookable: true,
        judged: { date: "2026-10-29", startTime: "19:00", endTime: "20:15" },
      });
    });

    it("returns a hard refusal with the reason and message", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi.fn().mockResolvedValue({
        kind: "hard",
        reason: "closed",
        message: "Closed for a private event",
      });

      expect(await checkBookingTime()).toMatchObject({
        bookable: false,
        reason: "closed",
        message: "Closed for a private event",
      });
    });

    it("sends a soft limit to staff's reservation form, never offering an override", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi
        .fn()
        .mockResolvedValue({ kind: "soft", limits: [], message: "Over the party-size limit" });

      const result = await checkBookingTime();

      expect(result).toMatchObject({
        bookable: false,
        softLimit: true,
        message: "Over the party-size limit",
        note: expect.stringMatching(/staff override.*reservation form/i),
      });
      expect(JSON.stringify(result)).not.toMatch(/book anyway/i);
    });

    it("passes the soft-limit codes through and says what each one means", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi.fn().mockResolvedValue({
        kind: "soft",
        limits: ["pacing", "after_last_seating"],
        message: "Over the pacing limit",
      });

      const result = (await checkBookingTime()) as { limits: string[]; note: string };

      expect(result.limits).toEqual(["pacing", "after_last_seating"]);
      expect(result.note).toMatch(/pacing: .*covers/i);
      expect(result.note).toMatch(/after_last_seating: .*last seating/i);
      expect(result.note).not.toMatch(/party_size:/);
    });

    it("does not call a refused party too large: it can be under a minimum (#14746)", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi.fn().mockResolvedValue({
        kind: "soft",
        limits: ["party_size"],
        message: "Outside the party sizes",
      });

      const result = (await checkBookingTime()) as { note: string };

      expect(result.note).toMatch(/party_size: .*smaller or larger/i);
    });

    it.each([
      ["2026-02-30", "19:00"],
      ["2026-13-01", "19:00"],
      ["2026-10-29", "99:99"],
      ["2026-10-29", "24:00"],
    ])("rejects out-of-range %s %s without calling the API", async (date, startTime) => {
      const checkBooking = vi.fn();
      (api.availability as Record<string, unknown>).checkBooking = checkBooking;

      expect(await checkBookingTime({ date, startTime })).toMatchObject({ rejected: true });
      expect(checkBooking).not.toHaveBeenCalled();
    });

    it("localToInstant returns undefined for impossible calendar values", () => {
      expect(localToInstant("2026-02-30", "10:00", undefined)).toBeUndefined();
      expect(localToInstant("2026-02-28", "10:60", undefined)).toBeUndefined();
      expect(localToInstant("2026-02-28", "10:00", undefined)).toBe("2026-02-28T10:00:00.000Z");
    });

    it("localToInstant returns undefined for nonexistent DST spring-forward wall times", () => {
      // 2026-03-08 jumps from 02:00 PST to 03:00 PDT in America/Los_Angeles.
      expect(localToInstant("2026-03-08", "02:30", "America/Los_Angeles")).toBeUndefined();
      // Times right before and after the gap still resolve.
      expect(localToInstant("2026-03-08", "01:30", "America/Los_Angeles")).toBe(
        "2026-03-08T09:30:00.000Z"
      );
      expect(localToInstant("2026-03-08", "03:30", "America/Los_Angeles")).toBe(
        "2026-03-08T10:30:00.000Z"
      );
    });

    it("reports unknown on a 5xx", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi
        .fn()
        .mockRejectedValue(problem(502));

      expect(await checkBookingTime()).toMatchObject({ unknown: true });
    });

    it("reports a 400 as rejected with the server's detail", async () => {
      (api.availability as Record<string, unknown>).checkBooking = vi
        .fn()
        .mockRejectedValue(problem(400, { detail: "bad start" }));

      expect(await checkBookingTime()).toEqual({ rejected: true, error: "bad start" });
    });

    it("rejects an unreadable time without calling the API", async () => {
      const result = await checkBookingTime({ startTime: "late" });

      expect(result).toMatchObject({ rejected: true });
    });
  });

  describe("create_reservation gate refusals", () => {
    const input = {
      guestName: "Smith",
      date: "2026-05-18",
      startTime: "19:00",
      endTime: "21:00",
      partySize: 4,
      tableId: "t1",
    };

    it("passes a 422 outside-availability detail and code through, and says not to retry", async () => {
      api.reservations.create.mockRejectedValue(
        problem(422, {
          code: "outside-availability",
          reason: "closed",
          detail: "The venue is closed on 2026-05-18.",
        })
      );
      const tools = createConfirmedTools("create_reservation", input);

      const result = await tools.create_reservation!.execute!(input, toolCtx);

      expect(result).toMatchObject({
        refused: true,
        code: "outside-availability",
        reason: "closed",
        error: "The venue is closed on 2026-05-18.",
        note: expect.stringMatching(/do not retry/i),
      });
      expect(JSON.stringify(result)).not.toMatch(/try again/i);
    });

    it("says to check before trying again for a 5xx: it may have saved", async () => {
      api.reservations.create.mockRejectedValue(problem(503));
      const tools = createConfirmedTools("create_reservation", input);

      expect(await tools.create_reservation!.execute!(input, toolCtx)).toEqual({
        outcome: "unsure",
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
        unsure: true,
      });
    });

    it("treats a 409 conflict as a final refusal", async () => {
      api.reservations.create.mockRejectedValue(problem(409, { detail: "Table already booked." }));
      const tools = createConfirmedTools("create_reservation", input);

      expect(await tools.create_reservation!.execute!(input, toolCtx)).toMatchObject({
        refused: true,
        error: "Table already booked.",
        note: expect.stringMatching(/do not retry/i),
      });
    });

    it("does not relay a 400 from our own malformed request as a venue refusal", async () => {
      api.reservations.create.mockRejectedValue(problem(400, { detail: "body/startTime invalid" }));
      const tools = createConfirmedTools("create_reservation", input);

      const result = await tools.create_reservation!.execute!(input, toolCtx);

      expect(result).toEqual({
        outcome: "refused",
        error: "Failed to create reservation: body/startTime invalid",
      });
      expect(result).not.toHaveProperty("refused");
    });
  });

  describe("lookup_reservation", () => {
    it("calls api.reservations.list with filters", async () => {
      const mockRes = {
        data: [{ id: "r1", guestName: "Smith" }],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
      };
      api.reservations.list.mockResolvedValue(mockRes);
      api.guests.search.mockResolvedValue({ data: [] });

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const lookupReservationTool = tools.lookup_reservation;
      if (!lookupReservationTool) throw new Error("expected lookup_reservation tool");
      const result = await lookupReservationTool.execute!(
        { guestName: "Smith", date: "2026-05-18", venueId: "v1" },
        toolCtx
      );

      expect(api.reservations.list).toHaveBeenCalledWith({
        date: "2026-05-18",
        venueId: "v1",
        guestName: "Smith",
        limit: 100,
      });
      expect(result).toEqual({ reservations: mockRes.data });
    });

    it("reads every page of a busy date", async () => {
      api.reservations.list
        .mockResolvedValueOnce({ data: [{ id: "r1" }], pagination: { hasNext: true } })
        .mockResolvedValueOnce({ data: [{ id: "r101" }], pagination: { hasNext: false } });

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const result = await tools.lookup_reservation!.execute!({ date: "2026-05-18" }, toolCtx);

      expect(result).toEqual({ reservations: [{ id: "r1" }, { id: "r101" }] });
    });

    it.each([{}, { guestName: "  " }])(
      "asks for a name or a date instead of reading the oldest bookings (%j) (#14795)",
      async (input) => {
        const tools = createAgentTools(log, api as never, { venueId: "v1" });
        const result = await tools.lookup_reservation!.execute!(input, toolCtx);

        expect(result).toEqual({ error: expect.stringMatching(/guest name or a date/) });
        expect(api.reservations.list).not.toHaveBeenCalled();
      }
    );

    it("keeps a booking whose name differs only by an accent (#14762)", async () => {
      const walkIn = { id: "r1", guestName: "José Walk-in" };
      api.reservations.list.mockResolvedValue({ data: [walkIn] });
      api.guests.search.mockResolvedValue({ data: [] });

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const result = await tools.lookup_reservation!.execute!({ guestName: "Jose" }, toolCtx);

      expect(result).toEqual({ reservations: [walkIn] });
    });

    it("returns error on failure", async () => {
      api.reservations.list.mockRejectedValue(new Error("fail"));

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const lookupReservationTool = tools.lookup_reservation;
      if (!lookupReservationTool) throw new Error("expected lookup_reservation tool");
      const result = await lookupReservationTool.execute!({ guestName: "Smith" }, toolCtx);

      expect(result).toEqual({
        error: "Couldn't read the reservations. Ask the user to try again.",
      });
    });
  });

  describe("guest details stay out of the logs", () => {
    /** What pino writes for an error: its message as well, where the client puts the query. */
    const written = () =>
      JSON.stringify(
        [...vi.mocked(log.info).mock.calls, ...vi.mocked(log.error).mock.calls],
        (_key, value: unknown) =>
          value instanceof Error ? { ...value, message: value.message } : value
      );
    const failure = () =>
      Object.assign(new Error("GET /guests?query=Okafor failed: 409 Okafor is booked"), {
        path: "/guests?query=Okafor",
        problemDetails: { status: 409, code: "conflict", detail: "Okafor is booked" },
      });
    const WRITE_INPUT = {
      guestName: "Okafor",
      date: "2026-12-01",
      startTime: "18:00",
      endTime: "20:00",
      partySize: 2,
      tableId: "t1",
    };

    it.each([
      ["search_guests", { query: "Okafor" }],
      ["lookup_reservation", { guestName: "Okafor" }],
      ["create_reservation", WRITE_INPUT],
      ["modify_reservation", { reservationId: "r1", notes: "Okafor, call 555-0100" }],
      ["seat_walk_in", { partySize: 2, tableId: "t1", guestName: "Okafor" }],
      ["cancel_reservation", { reservationId: "r1" }],
    ] as const)("%s logs neither its input nor the failure's echo of it", async (name, input) => {
      api.reservations.list.mockResolvedValue({ data: [] });
      api.reservations.get.mockResolvedValue({ id: "r1", venueId: "v1" });
      api.guests.search.mockRejectedValue(failure());
      for (const fn of ["create", "update", "walkIn", "cancel"] as const) {
        api.reservations[fn].mockRejectedValue(failure());
      }
      const tools = createConfirmedTools(name, input);

      await tools[name]!.execute!(input as never, toolCtx);

      // It reached the call and failed: a refused input would pass this test without testing it.
      expect(log.error).toHaveBeenCalledWith(expect.anything(), `${name} failed`);
      expect(written()).not.toMatch(/Okafor|555-0100/);
    });

    it("logs the failure's status and code, and the ids", async () => {
      api.guests.search.mockRejectedValue(failure());
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      await tools.search_guests!.execute!({ query: "Okafor" }, toolCtx);

      expect(log.error).toHaveBeenCalledWith(
        { status: 409, code: "conflict", venueId: "v1" },
        "search_guests failed"
      );
    });

    it("keeps a failed response validation's query out too", async () => {
      api.guests.search.mockRejectedValue(
        Object.assign(new Error("GET /guests?query=Okafor failed validation: bad"), {
          name: "ApiValidationError",
          path: "/guests?query=Okafor",
        })
      );
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      await tools.search_guests!.execute!({ query: "Okafor" }, toolCtx);

      expect(written()).not.toContain("Okafor");
      expect(written()).toContain("ApiValidationError");
    });

    it("still logs a network failure whole, which holds no request data", async () => {
      const down = new TypeError("fetch failed");
      api.guests.search.mockRejectedValue(down);
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      await tools.search_guests!.execute!({ query: "Okafor" }, toolCtx);

      expect(log.error).toHaveBeenCalledWith({ err: down, venueId: "v1" }, "search_guests failed");
    });
  });

  describe("search_guests", () => {
    it("gives each guest's last visit as the venue's own date (#15062)", async () => {
      api.guests.search.mockResolvedValue({
        data: [
          { id: "g1", name: "Ana", lastVisit: "2026-11-13T01:00:00.000Z" },
          { id: "g2", name: "Ben", lastVisit: null },
        ],
      });
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/New_York",
      });

      const result = await tools.search_guests!.execute!({ query: "a" } as never, toolCtx);

      expect(result).toMatchObject({
        guests: [
          { id: "g1", lastVisit: "2026-11-12" },
          { id: "g2", lastVisit: null },
        ],
      });
    });

    it("calls api.guests.search with query and venueId", async () => {
      const mockGuests = {
        data: [{ id: "g1", name: "Smith", lastVisit: null }],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
      };
      api.guests.search.mockResolvedValue(mockGuests);

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const searchGuestsTool = tools.search_guests;
      if (!searchGuestsTool) throw new Error("expected search_guests tool");
      const result = await searchGuestsTool.execute!({ query: "Smith", venueId: "v1" }, toolCtx);

      expect(api.guests.search).toHaveBeenCalledWith({
        venueId: "v1",
        query: "Smith",
      });
      expect(result).toEqual({ guests: mockGuests.data });
    });

    it("returns error on failure", async () => {
      api.guests.search.mockRejectedValue(new Error("fail"));

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const searchGuestsTool = tools.search_guests;
      if (!searchGuestsTool) throw new Error("expected search_guests tool");
      const result = await searchGuestsTool.execute!({ query: "Smith", venueId: "v1" }, toolCtx);

      expect(result).toEqual({ error: "Couldn't read the guests. Ask the user to try again." });
    });
  });

  describe("get_table_status", () => {
    it("calls api.tables.list for all tables in venue", async () => {
      const mockTables = {
        data: [{ id: "t1", tableNumber: "1", status: "AVAILABLE" }],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
        hasMore: false,
      };
      api.tables.list.mockResolvedValue(mockTables);

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const getTableStatusTool = tools.get_table_status;
      if (!getTableStatusTool) throw new Error("expected get_table_status tool");
      const result = await getTableStatusTool.execute!({ venueId: "v1" }, toolCtx);

      expect(api.tables.list).toHaveBeenCalledWith({
        venueId: "v1",
        limit: 100,
        activeOnly: true,
      });
      expect(result).toEqual({ tables: mockTables.data });
    });

    it("still lists all tables even when tableNumber specified", async () => {
      const mockTables = {
        data: [
          { id: "t1", tableNumber: "1", status: "AVAILABLE" },
          { id: "t5", tableNumber: "5", status: "OCCUPIED" },
        ],
        total: 2,
        page: 1,
        limit: 50,
        totalPages: 1,
        hasMore: false,
      };
      api.tables.list.mockResolvedValue(mockTables);

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const getTableStatusTool = tools.get_table_status;
      if (!getTableStatusTool) throw new Error("expected get_table_status tool");
      const result = await getTableStatusTool.execute!({ venueId: "v1", tableNumber: 5 }, toolCtx);

      expect(api.tables.list).toHaveBeenCalledWith({
        venueId: "v1",
        limit: 100,
        activeOnly: true,
      });
      expect(result).toEqual({ tables: mockTables.data });
    });

    it("returns error on failure", async () => {
      api.tables.list.mockRejectedValue(new Error("fail"));

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const getTableStatusTool = tools.get_table_status;
      if (!getTableStatusTool) throw new Error("expected get_table_status tool");
      const result = await getTableStatusTool.execute!({ venueId: "v1" }, toolCtx);

      expect(result).toEqual({
        error: "Couldn't read the table status. Ask the user to try again.",
      });
    });
  });

  describe("list_today_reservations", () => {
    it("calls api.reservations.list with date and venueId", async () => {
      const mockRes = {
        data: [{ id: "r1", date: "2026-05-18" }],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
        hasMore: false,
      };
      api.reservations.list.mockResolvedValue(mockRes);

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const listTodayReservationsTool = tools.list_today_reservations;
      if (!listTodayReservationsTool) throw new Error("expected list_today_reservations tool");
      const result = await listTodayReservationsTool.execute!(
        { venueId: "v1", date: "2026-05-18" },
        toolCtx
      );

      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "v1",
        date: "2026-05-18",
        page: 1,
        limit: 100,
      });
      expect(result).toEqual({ reservations: mockRes.data });
    });

    it("filters by status when provided", async () => {
      const mockRes = { data: [], total: 0, page: 1, limit: 50, totalPages: 0, hasMore: false };
      api.reservations.list.mockResolvedValue(mockRes);

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const listTodayReservationsTool = tools.list_today_reservations;
      if (!listTodayReservationsTool) throw new Error("expected list_today_reservations tool");
      await listTodayReservationsTool.execute!(
        { venueId: "v1", status: "CONFIRMED" as const },
        toolCtx
      );

      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "v1",
        date: expect.any(String),
        page: 1,
        limit: 100,
        status: "CONFIRMED",
      });
    });

    it("returns error on failure", async () => {
      api.reservations.list.mockRejectedValue(new Error("fail"));

      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const listTodayReservationsTool = tools.list_today_reservations;
      if (!listTodayReservationsTool) throw new Error("expected list_today_reservations tool");
      const result = await listTodayReservationsTool.execute!({ venueId: "v1" }, toolCtx);

      expect(result).toEqual({
        error: "Couldn't read the reservations. Ask the user to try again.",
      });
    });
  });

  describe("older read tools report failures through readFailure", () => {
    const READS = [
      ["lookup_reservation", { guestName: "Smith" }, "the reservations"],
      ["search_guests", { query: "Smith" }, "the guests"],
      ["get_table_status", {}, "the table status"],
      ["list_today_reservations", {}, "the reservations"],
    ] as const;

    function failAllReads(err: unknown) {
      api.reservations.list.mockRejectedValue(err);
      api.guests.search.mockRejectedValue(err);
      api.tables.list.mockRejectedValue(err);
    }

    it.each(READS)(
      "%s tells the model a 403 is a permission refusal",
      async (name, input, what) => {
        failAllReads(problem(403));
        const tools = createAgentTools(log, api as never, { venueId: "v1" });

        const result = await tools[name]!.execute!(input as never, toolCtx);

        expect(result).toEqual({
          refused: true,
          error: `The user doesn't have permission to see ${what}.`,
        });
        expect(log.error).toHaveBeenCalledWith(expect.anything(), `${name} failed`);
      }
    );

    it.each(READS)("%s passes another refusal's detail through", async (name, input) => {
      failAllReads(problem(400, { detail: "venueId is invalid" }));
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools[name]!.execute!(input as never, toolCtx);

      expect(result).toEqual({ refused: true, error: "venueId is invalid" });
    });

    it.each(READS)("%s asks for a retry on a transient failure", async (name, input, what) => {
      failAllReads(problem(503));
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools[name]!.execute!(input as never, toolCtx);

      expect(result).toEqual({ error: `Couldn't read ${what}. Ask the user to try again.` });
    });
  });

  describe("create_reservation", () => {
    it("calls api.reservations.create with correct params", async () => {
      const mockReservation = { id: "r1", guestName: "Smith", status: "CONFIRMED" };
      api.reservations.create.mockResolvedValue(mockReservation);

      const tools = createConfirmedTools("create_reservation", {
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 4,
        tableId: "t1",
      });
      const createReservationTool = tools.create_reservation;
      if (!createReservationTool) throw new Error("expected create_reservation tool");
      const result = await createReservationTool.execute!(
        {
          guestName: "Smith",
          date: "2026-05-18",
          startTime: "19:00",
          endTime: "21:00",
          partySize: 4,
          tableId: "t1",
        },
        toolCtx
      );

      // ISO instants in the UTC fallback zone, plus the session venue (requireVenueAccess).
      expect(api.reservations.create).toHaveBeenCalledWith({
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "2026-05-18T19:00:00.000Z",
        endTime: "2026-05-18T21:00:00.000Z",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
      expect(result).toEqual({
        outcome: "saved",
        reservation: mockReservation,
        undo: NOT_UNDOABLE,
      });
    });

    it("ends the booking by the service's turn times (#14745) when no end time is given", async () => {
      api.reservations.create.mockResolvedValue({ id: "r1" });
      api.availability.stayMinutes.mockResolvedValue(60);
      const input = {
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "19:00",
        partySize: 2,
        tableId: "t1",
      };
      const tools = createConfirmedTools("create_reservation", input);

      await tools.create_reservation!.execute!(input, toolCtx);

      expect(api.reservations.create).toHaveBeenCalledWith(
        expect.objectContaining({
          startTime: "2026-05-18T19:00:00.000Z",
          endTime: "2026-05-18T20:00:00.000Z",
        })
      );
    });

    it("books nothing when the duration rules can't be read for a missing end time", async () => {
      api.availability.stayMinutes.mockRejectedValue(problem(502));
      const input = {
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "19:00",
        partySize: 2,
        tableId: "t1",
      };
      const tools = createConfirmedTools("create_reservation", input);

      const result = await tools.create_reservation!.execute!(input, toolCtx);

      expect(api.reservations.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/nothing was booked/i) });
    });

    it("sends the exact body CreateReservationBodySchema accepts, in the venue's zone", async () => {
      api.reservations.create.mockResolvedValue({ id: "r1" });
      const input = {
        guestName: "Smith",
        date: "2026-10-29",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 4,
        tableId: "t1",
      };
      const tools = createConfirmedTools("create_reservation", input, "America/Los_Angeles");

      await tools.create_reservation!.execute!(input, toolCtx);

      const body = api.reservations.create.mock.calls[0]![0];
      expect(body).toEqual({
        guestName: "Smith",
        date: "2026-10-29",
        startTime: "2026-10-30T02:00:00.000Z",
        endTime: "2026-10-30T04:00:00.000Z",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
      expect(CreateReservationBodySchema.safeParse(body).success).toBe(true);
    });

    it("rolls an end at or before the start to the next day", async () => {
      api.reservations.create.mockResolvedValue({ id: "r1" });
      const input = {
        guestName: "Smith",
        date: "2026-10-29",
        startTime: "23:00",
        endTime: "01:00",
        partySize: 2,
        tableId: "t1",
      };
      const tools = createConfirmedTools("create_reservation", input, "America/Los_Angeles");

      await tools.create_reservation!.execute!(input, toolCtx);

      expect(api.reservations.create.mock.calls[0]![0]).toMatchObject({
        startTime: "2026-10-30T06:00:00.000Z",
        endTime: "2026-10-30T08:00:00.000Z",
      });
    });

    it("refuses an unreadable date or time without calling the API", async () => {
      const input = {
        guestName: "Smith",
        date: "2026-02-30",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 2,
        tableId: "t1",
      };
      const tools = createConfirmedTools("create_reservation", input);

      const result = await tools.create_reservation!.execute!(input, toolCtx);

      expect(result).toMatchObject({ error: expect.stringMatching(/YYYY-MM-DD/) });
      expect(api.reservations.create).not.toHaveBeenCalled();
    });

    it("passes optional notes", async () => {
      api.reservations.create.mockResolvedValue({ id: "r1" });

      const tools = createConfirmedTools("create_reservation", {
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 2,
        tableId: "t5",
        notes: "Window seat",
      });
      const createReservationTool = tools.create_reservation;
      if (!createReservationTool) throw new Error("expected create_reservation tool");
      await createReservationTool.execute!(
        {
          guestName: "Smith",
          date: "2026-05-18",
          startTime: "19:00",
          endTime: "21:00",
          partySize: 2,
          tableId: "t5",
          notes: "Window seat",
        },
        toolCtx
      );

      expect(api.reservations.create).toHaveBeenCalledWith(
        expect.objectContaining({ tableId: "t5", notes: "Window seat" })
      );
    });

    it("returns error on failure", async () => {
      api.reservations.create.mockRejectedValue(new Error("fail"));

      const tools = createConfirmedTools("create_reservation", {
        guestName: "Smith",
        date: "2026-05-18",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 4,
        tableId: "t1",
      });
      const createReservationTool = tools.create_reservation;
      if (!createReservationTool) throw new Error("expected create_reservation tool");
      const result = await createReservationTool.execute!(
        {
          guestName: "Smith",
          date: "2026-05-18",
          startTime: "19:00",
          endTime: "21:00",
          partySize: 4,
          tableId: "t1",
        },
        toolCtx
      );

      expect(result).toEqual({
        outcome: "unsure",
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
        unsure: true,
      });
    });
  });

  describe("modify_reservation", () => {
    // 23:30-01:00 in Los Angeles on 2026-12-05: already the 6th in UTC.
    const BOOKED = {
      id: "r1",
      venueId: "v1",
      status: "CONFIRMED",
      startTime: "2026-12-06T07:30:00.000Z",
      endTime: "2026-12-06T09:00:00.000Z",
      tableId: "t1",
      partySize: 4,
      notes: null,
    };

    beforeEach(() => {
      api.reservations.get.mockResolvedValue(BOOKED);
    });

    // #11213: the model is told why no card was built, so it can act.
    it("tells the model a table id is not a booking instead of asking for a confirmation", async () => {
      api.reservations.get.mockRejectedValue(
        Object.assign(new Error("refused"), { problemDetails: { status: 403 } })
      );
      api.tables.list.mockResolvedValue({ data: [] });
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.modify_reservation!.execute!(
        { reservationId: "t1", partySize: 6 },
        toolCtx
      );

      expect(result).toEqual({
        proposalRejected: true,
        error: expect.stringContaining("lookup_reservation"),
      });
      expect(api.reservations.update).not.toHaveBeenCalled();
    });

    it.each(["cancel_reservation", "seat_reservation", "mark_no_show"])(
      "tells the model why %s of a table id gets no confirmation (#11220)",
      async (name) => {
        api.reservations.get.mockRejectedValue(
          Object.assign(new Error("refused"), { problemDetails: { status: 404 } })
        );
        api.tables.list.mockResolvedValue({ data: [] });
        const tools = createAgentTools(log, api as never, { venueId: "v1" });

        const result = await tools[name]!.execute!({ reservationId: "t1" }, toolCtx);

        expect(result).toEqual({
          proposalRejected: true,
          error: expect.stringContaining("lookup_reservation"),
        });
      }
    );

    it("still holds a real booking's modify for confirmation", async () => {
      api.tables.list.mockResolvedValue({ data: [] });
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.modify_reservation!.execute!(
        { reservationId: "r1", partySize: 6 },
        toolCtx
      );

      expect(result).toMatchObject({ pendingConfirmation: true });
    });

    it.each([
      ["DEPOSIT_WOULD_EXPIRE", expect.stringMatching(/deposit may not last/)],
      [undefined, undefined],
    ])("says when a move outlives the deposit's card hold (%s, #15017)", async (code, warning) => {
      const input = { reservationId: "r1", date: "2026-12-20" };
      api.reservations.updateWithWarning.mockResolvedValue({
        reservation: { ...BOOKED, date: "2026-12-20" },
        ...(code && { warningCode: code }),
      });
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/Los_Angeles",
        userId: "user-1",
        confirmedAction: { actionId: "call-1", toolName: "modify_reservation", toolInput: input },
      });

      const result = await tools.modify_reservation!.execute!(input, toolCtx);

      expect(result).toMatchObject({ reservation: { id: "r1" }, outcome: "saved" });
      expect((result as { warning?: string }).warning).toEqual(warning);
    });

    it("keeps what the change left, so Undo can tell a newer one from it (#14652)", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const input = { reservationId: "r1", partySize: 6 };
      api.reservations.update.mockResolvedValue({ id: "r1", partySize: 6, notes: "Birthday" });
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/Los_Angeles",
        userId: "user-1",
        undoStore,
        confirmedAction: { actionId: "call-1", toolName: "modify_reservation", toolInput: input },
      });

      const result = await tools.modify_reservation!.execute!(input, toolCtx);
      const { changeId } = (result as { undo: { changeId: string } }).undo;
      expect(undoStore.get(changeId)?.snapshot).toMatchObject({ written: { partySize: 6 } });
    });

    it("keeps that the booking had no joined tables after a table move (#14652)", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const input = { reservationId: "r1", tableId: "t2" };
      api.reservations.update.mockResolvedValue({ id: "r1", tableId: "t2" });
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/Los_Angeles",
        userId: "user-1",
        undoStore,
        confirmedAction: { actionId: "call-1", toolName: "modify_reservation", toolInput: input },
      });

      const result = await tools.modify_reservation!.execute!(input, toolCtx);
      const { changeId } = (result as { undo: { changeId: string } }).undo;
      expect(undoStore.get(changeId)?.snapshot).toMatchObject({
        written: { tableId: "t2", combinationId: null },
      });
    });

    it("sends only what changed, with times as venue-local instants", async () => {
      const mockUpdated = { id: "r1", partySize: 6 };
      api.reservations.update.mockResolvedValue(mockUpdated);
      const input = { reservationId: "r1", startTime: "20:00", endTime: "21:30", partySize: 6 };
      const tools = createConfirmedTools("modify_reservation", input, "America/Los_Angeles");

      const result = await tools.modify_reservation!.execute!(input, toolCtx);

      // No date given: the booking keeps its venue-local date (the 5th, not UTC's 6th).
      expect(api.reservations.update).toHaveBeenCalledWith("r1", {
        startTime: "2026-12-06T04:00:00.000Z",
        endTime: "2026-12-06T05:30:00.000Z",
        partySize: 6,
      });
      expect(result).toEqual({ outcome: "saved", reservation: mockUpdated, undo: NOT_UNDOABLE });
    });

    it("does not resend the values the proposal prefilled unchanged", async () => {
      api.reservations.update.mockResolvedValue({ id: "r1" });
      const input = {
        reservationId: "r1",
        date: "2026-12-05",
        startTime: "23:30",
        endTime: "01:00",
        partySize: 4,
        tableId: "t1",
        notes: "Window please",
      };
      const tools = createConfirmedTools("modify_reservation", input, "America/Los_Angeles");

      await tools.modify_reservation!.execute!(input, toolCtx);

      expect(api.reservations.update).toHaveBeenCalledWith("r1", { notes: "Window please" });
    });

    it("refuses a booking from another venue and writes nothing", async () => {
      api.reservations.get.mockResolvedValue({ ...BOOKED, venueId: "v2" });
      const input = { reservationId: "r1", partySize: 6 };
      const tools = createConfirmedTools("modify_reservation", input);

      const result = await tools.modify_reservation!.execute!(input, toolCtx);

      expect(result).toMatchObject({ error: expect.stringMatching(/isn't at this venue/) });
      expect(api.reservations.update).not.toHaveBeenCalled();
    });

    it("refuses a time it can't read rather than sending it", async () => {
      const input = { reservationId: "r1", startTime: "late" };
      const tools = createConfirmedTools("modify_reservation", input);

      const result = await tools.modify_reservation!.execute!(input, toolCtx);

      expect(result).toMatchObject({ error: expect.stringMatching(/can't be read/) });
      expect(api.reservations.update).not.toHaveBeenCalled();
    });

    it("returns error on failure", async () => {
      api.reservations.update.mockRejectedValue(new Error("fail"));

      const tools = createConfirmedTools("modify_reservation", {
        reservationId: "r1",
        startTime: "20:00",
      });
      const modifyReservationTool = tools.modify_reservation;
      if (!modifyReservationTool) throw new Error("expected modify_reservation tool");
      const result = await modifyReservationTool.execute!(
        { reservationId: "r1", startTime: "20:00" },
        toolCtx
      );

      expect(result).toEqual({
        outcome: "unsure",
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
        unsure: true,
      });
    });

    it("says nothing changed on a definite refusal", async () => {
      api.reservations.update.mockRejectedValue(problem(409, { detail: "Table is taken." }));
      const input = { reservationId: "r1", startTime: "20:00" };
      const tools = createConfirmedTools("modify_reservation", input);

      expect(await tools.modify_reservation!.execute!(input, toolCtx)).toEqual({
        outcome: "refused",
        refused: true,
        error: "Table is taken. Nothing was changed.",
      });
    });
  });

  describe("cancel_reservation", () => {
    beforeEach(() => {
      api.reservations.get.mockResolvedValue({ id: "r1", venueId: "v1", status: "CONFIRMED" });
    });

    it("calls api.reservations.cancel with id", async () => {
      const mockCancelled = { id: "r1", status: "CANCELLED" };
      api.reservations.cancel.mockResolvedValue(mockCancelled);

      const tools = createConfirmedTools("cancel_reservation", { reservationId: "r1" });
      const cancelReservationTool = tools.cancel_reservation;
      if (!cancelReservationTool) throw new Error("expected cancel_reservation tool");
      const result = await cancelReservationTool.execute!({ reservationId: "r1" }, toolCtx);

      expect(api.reservations.cancel).toHaveBeenCalledWith("r1", { maxRetries: 0 });
      expect(result).toEqual({ reservation: mockCancelled, outcome: "saved", undo: NOT_UNDOABLE });
    });

    it("returns error on failure", async () => {
      api.reservations.cancel.mockRejectedValue(new Error("fail"));

      const tools = createConfirmedTools("cancel_reservation", { reservationId: "r1" });
      const cancelReservationTool = tools.cancel_reservation;
      if (!cancelReservationTool) throw new Error("expected cancel_reservation tool");
      const result = await cancelReservationTool.execute!({ reservationId: "r1" }, toolCtx);

      expect(result).toEqual({
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
        unsure: true,
        outcome: "unsure",
      });
    });
  });

  describe("seat_walk_in", () => {
    it("calls api.reservations.walkIn with correct params", async () => {
      const mockWalkIn = { id: "r1", status: "CONFIRMED" };
      api.reservations.walkIn.mockResolvedValue(mockWalkIn);

      const tools = createConfirmedTools("seat_walk_in", {
        venueId: "v1",
        partySize: 3,
        tableId: "t2",
        guestName: "Jones",
      });
      const seatWalkInTool = tools.seat_walk_in;
      if (!seatWalkInTool) throw new Error("expected seat_walk_in tool");
      const result = await seatWalkInTool.execute!(
        { venueId: "v1", partySize: 3, tableId: "t2", guestName: "Jones" },
        toolCtx
      );

      expect(api.reservations.walkIn).toHaveBeenCalledWith({
        venueId: "v1",
        partySize: 3,
        tableId: "t2",
        guestName: "Jones",
      });
      expect(result).toEqual({ outcome: "saved", reservation: mockWalkIn, undo: NOT_UNDOABLE });
    });

    it("returns error when no tableId provided", async () => {
      const tools = createConfirmedTools("seat_walk_in", { venueId: "v1", partySize: 2 });
      const seatWalkInTool = tools.seat_walk_in;
      if (!seatWalkInTool) throw new Error("expected seat_walk_in tool");
      const result = await seatWalkInTool.execute!({ venueId: "v1", partySize: 2 }, toolCtx);

      expect(result).toEqual({
        outcome: "not-executed",
        error: "A table must be specified for walk-ins. Check available tables first.",
      });
    });

    it("returns error on API failure", async () => {
      api.reservations.walkIn.mockRejectedValue(new Error("fail"));

      const tools = createConfirmedTools("seat_walk_in", {
        venueId: "v1",
        partySize: 2,
        tableId: "t1",
      });
      const seatWalkInTool = tools.seat_walk_in;
      if (!seatWalkInTool) throw new Error("expected seat_walk_in tool");
      const result = await seatWalkInTool.execute!(
        { venueId: "v1", partySize: 2, tableId: "t1" },
        toolCtx
      );

      expect(result).toEqual({
        outcome: "unsure",
        error: "Couldn't confirm the change was saved. Check get_table_status before trying again.",
        unsure: true,
      });
    });

    it("says nothing changed on a definite refusal", async () => {
      api.reservations.walkIn.mockRejectedValue(problem(409, { detail: "Table is taken." }));
      const input = { partySize: 2, tableId: "t1" };
      const tools = createConfirmedTools("seat_walk_in", input);

      expect(await tools.seat_walk_in!.execute!(input, toolCtx)).toEqual({
        outcome: "refused",
        refused: true,
        error: "Table is taken. Nothing was changed.",
      });
    });
  });

  describe("confirmation gate (write tools)", () => {
    beforeEach(() => {
      api.reservations.get.mockResolvedValue({ id: "r1", venueId: "v1", status: "CONFIRMED" });
    });

    it("does not call the API for a write tool without a confirmed action", async () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const cancelTool = tools.cancel_reservation;
      if (!cancelTool) throw new Error("expected cancel_reservation tool");
      const result = await cancelTool.execute!({ reservationId: "r1" }, toolCtx);

      expect(api.reservations.cancel).not.toHaveBeenCalled();
      expect(result).toEqual({
        pendingConfirmation: true,
        message: expect.stringContaining("confirm"),
      });
    });

    it("executes the confirmed input, ignoring the model's re-derived input", async () => {
      const mockCancelled = { id: "r1", status: "CANCELLED" };
      api.reservations.cancel.mockResolvedValue(mockCancelled);

      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        confirmedAction: {
          actionId: "call-1",
          toolName: "cancel_reservation",
          toolInput: { reservationId: "r1" },
        },
      });
      const cancelTool = tools.cancel_reservation;
      if (!cancelTool) throw new Error("expected cancel_reservation tool");
      const result = await cancelTool.execute!({ reservationId: "other-res" }, toolCtx);

      expect(api.reservations.cancel).toHaveBeenCalledTimes(1);
      expect(api.reservations.cancel).toHaveBeenCalledWith("r1", { maxRetries: 0 });
      expect(result).toEqual({ reservation: mockCancelled, outcome: "saved", undo: NOT_UNDOABLE });
    });

    it("executes a confirmed action at most once per request", async () => {
      api.reservations.cancel.mockResolvedValue({ id: "r1", status: "CANCELLED" });

      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        confirmedAction: {
          actionId: "call-1",
          toolName: "cancel_reservation",
          toolInput: { reservationId: "r1" },
        },
      });
      const cancelTool = tools.cancel_reservation;
      if (!cancelTool) throw new Error("expected cancel_reservation tool");
      await cancelTool.execute!({ reservationId: "r1" }, toolCtx);
      const second = await cancelTool.execute!({ reservationId: "r1" }, toolCtx);

      expect(api.reservations.cancel).toHaveBeenCalledTimes(1);
      expect(second).toEqual({ error: expect.stringContaining("already") });
    });

    it("a confirmed action arms only its own tool", async () => {
      const tools = createAgentTools(log, api as never, {
        confirmedAction: {
          actionId: "call-1",
          toolName: "cancel_reservation",
          toolInput: { reservationId: "r1" },
        },
      });
      const createTool = tools.create_reservation;
      if (!createTool) throw new Error("expected create_reservation tool");
      const result = await createTool.execute!(
        {
          guestName: "Smith",
          date: "2026-05-18",
          startTime: "19:00",
          endTime: "21:00",
          partySize: 4,
          tableId: "t1",
        },
        toolCtx
      );

      expect(api.reservations.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        pendingConfirmation: true,
        message: expect.stringContaining("confirm"),
      });
    });

    it("rejects a confirmed input that fails the tool's schema without executing", async () => {
      const tools = createAgentTools(log, api as never, {
        confirmedAction: {
          actionId: "call-1",
          toolName: "create_reservation",
          toolInput: { date: "2026-05-18" },
        },
      });
      const createTool = tools.create_reservation;
      if (!createTool) throw new Error("expected create_reservation tool");
      const result = await createTool.execute!(
        {
          guestName: "Smith",
          date: "2026-05-18",
          startTime: "19:00",
          endTime: "21:00",
          partySize: 4,
          tableId: "t1",
        },
        toolCtx
      );

      expect(api.reservations.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringContaining("invalid") });
    });

    it("read tools are unaffected by the gate", async () => {
      api.reservations.list.mockResolvedValue({
        data: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
      });
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const lookupTool = tools.lookup_reservation;
      if (!lookupTool) throw new Error("expected lookup_reservation tool");
      await lookupTool.execute!({ date: "2026-05-18" }, toolCtx);

      expect(api.reservations.list).toHaveBeenCalled();
    });
  });

  describe("session venue + time zone context", () => {
    const VENUE_TOOLS = [
      "check_availability",
      "lookup_reservation",
      "search_guests",
      "get_table_status",
      "list_today_reservations",
      "seat_walk_in",
      "update_table_status",
    ];

    it("never asks the model for a venueId", () => {
      const tools = createAgentTools(log, api as never, { venueId: "venue-1" });
      for (const name of VENUE_TOOLS) {
        const schema = tools[name]?.inputSchema as { shape?: Record<string, unknown> } | undefined;
        expect(schema?.shape, name).toBeDefined();
        expect(Object.keys(schema!.shape!), name).not.toContain("venueId");
      }
    });

    it("scopes read tools to the session venue", async () => {
      api.venues.get.mockResolvedValue({ slug: "venue-one" });
      api.availability.getVenueAvailability.mockResolvedValue({ data: [] });
      api.guests.search.mockResolvedValue({ data: [] });
      const tools = createAgentTools(log, api as never, { venueId: "venue-1" });

      await tools.check_availability!.execute!({ date: "2026-05-18", partySize: 4 }, toolCtx);
      await tools.search_guests!.execute!({ query: "Lopez" }, toolCtx);

      expect(api.availability.getVenueAvailability).toHaveBeenCalledWith("venue-1", {
        date: "2026-05-18",
        partySize: 4,
      });
      expect(api.guests.search).toHaveBeenCalledWith({ venueId: "venue-1", query: "Lopez" });
    });

    it("answers a clear error, without calling the API, when no venue is selected", async () => {
      const tools = createAgentTools(log, api as never);
      const result = await tools.list_today_reservations!.execute!({}, toolCtx);

      expect(result).toEqual({ error: expect.stringMatching(/no venue/i) });
      expect(api.reservations.list).not.toHaveBeenCalled();
    });

    it("lookup_reservation finds a guest's reservations past the first page", async () => {
      api.guests.search.mockResolvedValue({ data: [{ id: "g-garcia", name: "Ana Garcia" }] });
      api.reservations.list.mockImplementation(async (params: { guestId?: string }) =>
        params.guestId === "g-garcia"
          ? { data: [{ id: "r-late", guestName: "Ana Garcia" }] }
          : { data: [] }
      );
      const tools = createAgentTools(log, api as never, { venueId: "venue-1" });

      const result = await tools.lookup_reservation!.execute!({ guestName: "garcia" }, toolCtx);

      expect(api.guests.search).toHaveBeenCalledWith({ venueId: "venue-1", query: "garcia" });
      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "venue-1",
        guestId: "g-garcia",
        limit: 100,
      });
      expect(result).toEqual({ reservations: [{ id: "r-late", guestName: "Ana Garcia" }] });
    });

    it("lookup_reservation also matches reservations whose guest has no profile", async () => {
      api.guests.search.mockResolvedValue({ data: [] });
      api.reservations.list.mockResolvedValue({
        data: [{ id: "r1", guestName: "Ana Garcia" }],
      });
      const tools = createAgentTools(log, api as never, { venueId: "venue-1" });

      const result = await tools.lookup_reservation!.execute!(
        { guestName: "garcia", date: "2026-10-24" },
        toolCtx
      );

      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "venue-1",
        date: "2026-10-24",
        guestName: "garcia",
        limit: 100,
      });
      expect(result).toEqual({ reservations: [{ id: "r1", guestName: "Ana Garcia" }] });
    });

    it("lookup_reservation asks the server for the name, so an upcoming booking is found", async () => {
      api.guests.search.mockResolvedValue({ data: [] });
      api.reservations.list.mockImplementation(async (params: { guestName?: string }) => ({
        data: params.guestName ? [{ id: "r-new", guestName: "John Park" }] : [],
      }));
      const tools = createAgentTools(log, api as never, { venueId: "venue-1" });

      const result = await tools.lookup_reservation!.execute!(
        { guestName: " John Park " },
        toolCtx
      );

      expect(api.reservations.list).toHaveBeenCalledWith({
        venueId: "venue-1",
        guestName: "John Park",
        limit: 100,
      });
      expect(result).toEqual({ reservations: [{ id: "r-new", guestName: "John Park" }] });
    });

    it("list_today_reservations defaults to today in the venue's time zone, not UTC", async () => {
      vi.useFakeTimers();
      // 7pm Pacific on Oct 24 is already Oct 25 in UTC.
      vi.setSystemTime(new Date("2026-10-25T02:00:00Z"));
      try {
        api.reservations.list.mockResolvedValue({ data: [] });
        const tools = createAgentTools(log, api as never, {
          venueId: "venue-1",
          timeZone: "America/Los_Angeles",
        });

        await tools.list_today_reservations!.execute!({}, toolCtx);

        expect(api.reservations.list).toHaveBeenCalledWith(
          expect.objectContaining({ venueId: "venue-1", date: "2026-10-24" })
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("update_table_status", () => {
    it("calls api.tables.updateStatus with table id and status", async () => {
      const mockTable = { id: "t1", tableNumber: "3", status: "DIRTY" };
      api.tables.list.mockResolvedValue({
        data: [{ id: "t1", tableNumber: "3", status: "OCCUPIED" }],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
        hasMore: false,
      });
      api.tables.updateStatus.mockResolvedValue(mockTable);

      const tools = createConfirmedTools("update_table_status", {
        venueId: "v1",
        table: "3",
        status: "DIRTY",
      });
      const updateTableStatusTool = tools.update_table_status;
      if (!updateTableStatusTool) throw new Error("expected update_table_status tool");
      const result = await updateTableStatusTool.execute!(
        { venueId: "v1", table: "3", status: "DIRTY" as const },
        toolCtx
      );

      expect(api.tables.list).toHaveBeenCalledWith({
        venueId: "v1",
        limit: 100,
        activeOnly: true,
      });
      expect(api.tables.updateStatus).toHaveBeenCalledWith("t1", "DIRTY");
      expect(result).toEqual({ outcome: "saved", table: mockTable, undo: NOT_UNDOABLE });
    });

    it("finds a table by its name when it has no number", async () => {
      // Live run 2026-10-24: this venue's tables have names and no numbers, so
      // "Table 12 is clean" could never resolve by number (F17).
      api.tables.list.mockResolvedValue({
        data: [{ id: "t-patio", name: "Patio 2", tableNumber: null, status: "DIRTY" }],
      });
      api.tables.updateStatus.mockResolvedValue({ id: "t-patio", status: "READY" });

      const tools = createConfirmedTools("update_table_status", {
        table: "patio 2",
        status: "READY",
      });
      const result = await tools.update_table_status!.execute!(
        { table: "patio 2", status: "READY" as const },
        toolCtx
      );

      expect(api.tables.updateStatus).toHaveBeenCalledWith("t-patio", "READY");
      expect(result).toEqual({
        outcome: "saved",
        table: { id: "t-patio", status: "READY" },
        undo: NOT_UNDOABLE,
      });
    });

    it("prefers a table's number, and refuses an ambiguous name instead of guessing", async () => {
      api.tables.list.mockResolvedValue({
        data: [
          { id: "a", name: "12", tableNumber: null, status: "DIRTY" },
          { id: "b", name: "Patio", tableNumber: "12", status: "DIRTY" },
          { id: "c", name: "Bar", tableNumber: null, status: "DIRTY" },
          { id: "d", name: "bar", tableNumber: null, status: "DIRTY" },
        ],
      });
      api.tables.updateStatus.mockResolvedValue({ id: "b", status: "READY" });

      const byNumber = createConfirmedTools("update_table_status", {
        table: "12",
        status: "READY",
      });
      await byNumber.update_table_status!.execute!(
        { table: "12", status: "READY" as const },
        toolCtx
      );
      expect(api.tables.updateStatus).toHaveBeenCalledWith("b", "READY");

      vi.mocked(api.tables.updateStatus).mockClear();
      const ambiguous = createConfirmedTools("update_table_status", {
        table: "BAR",
        status: "READY",
      });
      const result = await ambiguous.update_table_status!.execute!(
        { table: "BAR", status: "READY" as const },
        toolCtx
      );
      expect(api.tables.updateStatus).not.toHaveBeenCalled();
      expect(result).toEqual({
        outcome: "not-executed",
        error: expect.stringMatching(/ambiguous/i),
      });
    });

    it("returns error when table not found", async () => {
      api.tables.list.mockResolvedValue({
        data: [],
        total: 0,
        page: 1,
        limit: 50,
        totalPages: 0,
        hasMore: false,
      });

      const tools = createConfirmedTools("update_table_status", {
        venueId: "v1",
        table: "99",
        status: "AVAILABLE",
      });
      const updateTableStatusTool = tools.update_table_status;
      if (!updateTableStatusTool) throw new Error("expected update_table_status tool");
      const result = await updateTableStatusTool.execute!(
        { venueId: "v1", table: "99", status: "AVAILABLE" as const },
        toolCtx
      );

      expect(result).toEqual({
        outcome: "not-executed",
        error: "Table 99 not found in this venue.",
      });
    });

    describe("a venue with more tables than the client's default page", () => {
      const TABLES = Array.from({ length: 11 }, (_, i) => ({
        id: `t${i + 1}`,
        tableNumber: String(i + 1),
      }));

      beforeEach(() => {
        api.tables.list.mockImplementation(async ({ limit = 10 }: { readonly limit?: number }) => ({
          data: TABLES.slice(0, limit),
        }));
      });

      it("update_table_status finds the 11th table", async () => {
        api.tables.updateStatus.mockResolvedValue({ id: "t11", status: "READY" });
        const input = { table: "11", status: "READY" as const };
        const tools = createConfirmedTools("update_table_status", input);

        await tools.update_table_status!.execute!(input, toolCtx);

        expect(api.tables.updateStatus).toHaveBeenCalledWith("t11", "READY");
      });

      it("get_table_status reports the 11th table", async () => {
        const tools = createAgentTools(log, api as never, { venueId: "v1" });

        const result = await tools.get_table_status!.execute!({}, toolCtx);

        expect(result).toEqual({ tables: TABLES });
      });
    });

    it("says nothing changed when the read before the write fails", async () => {
      api.tables.list.mockRejectedValue(new Error("fail"));

      const tools = createConfirmedTools("update_table_status", {
        venueId: "v1",
        table: "1",
        status: "READY",
      });
      const updateTableStatusTool = tools.update_table_status;
      if (!updateTableStatusTool) throw new Error("expected update_table_status tool");
      const result = await updateTableStatusTool.execute!(
        { venueId: "v1", table: "1", status: "READY" as const },
        toolCtx
      );

      expect(result).toEqual({
        outcome: "not-executed",
        error:
          "Couldn't update the table status right now. Nothing was changed. Ask the user to try again shortly.",
      });
    });

    it("says to check before trying again when the status write gets no answer", async () => {
      api.tables.list.mockResolvedValue({ data: [{ id: "t1", tableNumber: "1" }] });
      api.tables.updateStatus.mockRejectedValue(problem(502));
      const input = { table: "1", status: "READY" as const };
      const tools = createConfirmedTools("update_table_status", input);

      expect(await tools.update_table_status!.execute!(input, toolCtx)).toEqual({
        outcome: "unsure",
        error: "Couldn't confirm the change was saved. Check get_table_status before trying again.",
        unsure: true,
      });
    });
  });

  describe("localTime on read tools", () => {
    const LA = "America/Los_Angeles";
    // 2026-05-19T02:30Z is 19:30 on 2026-05-18 in Los Angeles (PDT, UTC-7).
    const ACROSS_MIDNIGHT = "2026-05-19T02:30:00.000Z";

    function page<T>(data: T[]) {
      return { data, total: data.length, page: 1, limit: 50, totalPages: 1, hasMore: false };
    }

    async function run(name: string, input: Record<string, unknown>, timeZone?: string) {
      const tools = createAgentTools(log, api as never, { venueId: "v1", timeZone });
      const t = tools[name];
      if (!t?.execute) throw new Error(`expected ${name} tool`);
      return t.execute(input as never, toolCtx);
    }

    it("check_availability adds the venue-local HH:mm to each slot", async () => {
      api.venues.get.mockResolvedValue({ slug: "v" });
      api.availability.getVenueAvailability.mockResolvedValue({
        data: [{ time: "2026-05-18T19:30:00.000Z", available: true }],
      });
      const result = await run("check_availability", { date: "2026-05-18", partySize: 2 }, LA);
      expect(result).toEqual({
        slots: [{ time: "2026-05-18T19:30:00.000Z", available: true, localTime: "12:30" }],
      });
    });

    it("list_today_reservations converts startTime in the venue zone, keeping every field", async () => {
      const reservation = { id: "r1", status: "CONFIRMED", startTime: "2026-05-18T19:30:00.000Z" };
      api.reservations.list.mockResolvedValue(page([reservation]));
      const result = await run("list_today_reservations", { date: "2026-05-18" }, LA);
      expect(result).toEqual({
        reservations: [{ ...reservation, localTime: "12:30", localDateTime: expect.any(String) }],
      });
    });

    it("uses UTC when no time zone is given", async () => {
      const reservation = { id: "r1", startTime: "2026-05-18T19:30:00.000Z" };
      api.reservations.list.mockResolvedValue(page([reservation]));
      const result = await run("list_today_reservations", { date: "2026-05-18" });
      expect(result).toEqual({
        reservations: [{ ...reservation, localTime: "19:30", localDateTime: expect.any(String) }],
      });
    });

    it("gives the venue's clock time across a UTC date boundary", async () => {
      const reservation = { id: "r1", guestName: "Smith", startTime: ACROSS_MIDNIGHT };
      api.reservations.list.mockResolvedValue(page([reservation]));
      const result = await run("lookup_reservation", { date: "2026-05-18" }, LA);
      expect(result).toEqual({
        reservations: [{ ...reservation, localTime: "19:30", localDateTime: expect.any(String) }],
      });
    });

    it("writes midnight as 00:00, never 24:00", async () => {
      const reservation = { id: "r1", startTime: "2026-05-18T00:00:00.000Z" };
      api.reservations.list.mockResolvedValue(page([reservation]));
      const result = await run("list_today_reservations", { date: "2026-05-18" });
      expect(result).toEqual({
        reservations: [{ ...reservation, localTime: "00:00", localDateTime: expect.any(String) }],
      });
    });

    it("lookup_reservation by guest name adds localTime to the merged rows", async () => {
      const reservation = { id: "r1", guestName: "Smith", startTime: ACROSS_MIDNIGHT };
      api.reservations.list.mockResolvedValue(page([reservation]));
      api.guests.search.mockResolvedValue({ data: [{ id: "g1" }] });
      const result = await run("lookup_reservation", { guestName: "smith" }, LA);
      expect(result).toEqual({
        reservations: [{ ...reservation, localTime: "19:30", localDateTime: expect.any(String) }],
      });
    });

    describe("rows spanning several venue-local dates", () => {
      it("lookup_reservation prefixes each localTime with its venue-local date", async () => {
        const a = { id: "r1", startTime: "2026-10-16T16:26:00.000Z" };
        const b = { id: "r2", startTime: "2026-11-04T05:15:00.000Z" }; // Nov 3, 21:15 in LA
        api.reservations.list.mockResolvedValue(page([a, b]));
        const result = await run("lookup_reservation", { date: "2026-05-18" }, LA);
        expect(result).toEqual({
          reservations: [
            { ...a, localTime: "2026-10-16 09:26", localDateTime: expect.any(String) },
            { ...b, localTime: "2026-11-03 21:15", localDateTime: expect.any(String) },
          ],
        });
      });

      it("lists the rows oldest first, whatever order the API returned", async () => {
        const oct26 = { id: "r1", startTime: "2026-10-26T19:00:00.000Z" };
        const nov3 = { id: "r2", startTime: "2026-11-04T05:15:00.000Z" };
        const oct16 = { id: "r3", startTime: "2026-10-16T16:26:00.000Z" };
        api.reservations.list.mockResolvedValue(page([oct26, nov3, oct16]));
        const result = await run("lookup_reservation", { date: "2026-05-18" }, LA);
        expect(
          (result as { reservations: { id: string }[] }).reservations.map((r) => r.id)
        ).toEqual(["r3", "r1", "r2"]);
      });

      it("keeps a plain HH:mm when every row falls on one local date", async () => {
        const a = { id: "r1", startTime: "2026-10-16T16:26:00.000Z" };
        const b = { id: "r2", startTime: "2026-10-17T02:15:00.000Z" }; // Oct 16, 19:15 in LA
        api.reservations.list.mockResolvedValue(page([a, b]));
        const result = await run("lookup_reservation", { date: "2026-05-18" }, LA);
        expect(result).toEqual({
          reservations: [
            { ...a, localTime: "09:26", localDateTime: expect.any(String) },
            { ...b, localTime: "19:15", localDateTime: expect.any(String) },
          ],
        });
      });
    });

    it("omits localTime for an unparseable time without throwing", async () => {
      const reservation = { id: "r1", startTime: "not a time" };
      api.reservations.list.mockResolvedValue(page([reservation]));
      api.venues.get.mockResolvedValue({ slug: "v" });
      api.availability.getVenueAvailability.mockResolvedValue({
        data: [{ time: "soon", available: true }],
      });

      const listed = await run("list_today_reservations", { date: "2026-05-18" }, LA);
      expect(listed).toEqual({ reservations: [reservation] });
      expect((listed as { reservations: object[] }).reservations[0]).not.toHaveProperty(
        "localTime"
      );

      const slots = await run("check_availability", { date: "2026-05-18", partySize: 2 }, LA);
      expect((slots as { slots: object[] }).slots[0]).not.toHaveProperty("localTime");
    });

    it("omits localTime for an unknown time zone without failing the tool", async () => {
      const reservation = { id: "r1", startTime: "2026-05-18T19:30:00.000Z" };
      api.reservations.list.mockResolvedValue(page([reservation]));
      const result = await run("list_today_reservations", { date: "2026-05-18" }, "Not/AZone");
      expect(result).toEqual({ reservations: [reservation] });
      expect((result as { reservations: object[] }).reservations[0]).not.toHaveProperty(
        "localTime"
      );
    });
  });

  describe("localDateTime on reservation reads (#10979)", () => {
    function page<T>(data: T[]) {
      return { data, total: data.length, page: 1, limit: 50, totalPages: 1, hasMore: false };
    }

    async function rows(
      name: string,
      data: object[],
      options: { timeZone?: string; locale?: string } = {}
    ) {
      api.reservations.list.mockResolvedValue(page(data));
      const tools = createAgentTools(log, api as never, { venueId: "v1", ...options });
      const input = { date: "2026-05-18" };
      const result = (await tools[name]!.execute!(input as never, toolCtx)) as {
        reservations: Record<string, unknown>[];
      };
      return result.reservations;
    }

    /** ICU separates the time from AM/PM with a narrow no-break space. */
    const plain = (value: unknown) => String(value).replace(/\s/g, " ");

    it("adds a venue-local date and time beside the raw startTime", async () => {
      const startTime = "2026-11-04T05:15:00.000Z"; // Nov 3, 21:15 in Los Angeles
      const [row] = await rows("list_today_reservations", [{ id: "r1", startTime }], {
        timeZone: "America/Los_Angeles",
        locale: "en-US",
      });
      expect(row!["startTime"]).toBe(startTime);
      expect(plain(row!["localDateTime"])).toBe("Tue, Nov 3, 9:15 PM");
    });

    it("lookup_reservation carries it too", async () => {
      const [row] = await rows(
        "lookup_reservation",
        [{ id: "r1", startTime: "2026-11-04T05:15:00.000Z" }],
        { timeZone: "America/Los_Angeles", locale: "en-US" }
      );
      expect(plain(row!["localDateTime"])).toBe("Tue, Nov 3, 9:15 PM");
    });

    it("formats venue-local midnight in the venue zone, not UTC (fr-CA)", async () => {
      // 04:00Z on Nov 1 is midnight in Toronto (EDT, UTC-4).
      const [row] = await rows(
        "list_today_reservations",
        [{ id: "r1", startTime: "2026-11-01T04:00:00.000Z" }],
        { timeZone: "America/Toronto", locale: "fr-CA" }
      );
      expect(plain(row!["localDateTime"])).toBe("dim. 1 nov., 0 h 00");
    });

    it("keeps the last day of the month in the venue zone (es-MX)", async () => {
      // 05:30Z on Nov 1 is 23:30 on Oct 31 in Mexico City (UTC-6).
      const [row] = await rows(
        "list_today_reservations",
        [{ id: "r1", startTime: "2026-11-01T05:30:00.000Z" }],
        { timeZone: "America/Mexico_City", locale: "es-MX" }
      );
      expect(plain(row!["localDateTime"])).toBe("sáb 31 de oct, 11:30 p.m.");
    });

    it("defaults to en-US when no locale is given", async () => {
      const [row] = await rows("list_today_reservations", [
        { id: "r1", startTime: "2026-05-18T19:30:00.000Z" },
      ]);
      expect(plain(row!["localDateTime"])).toBe("Mon, May 18, 7:30 PM");
    });

    it("falls back to en-US for a locale the runtime rejects", async () => {
      const [row] = await rows(
        "list_today_reservations",
        [{ id: "r1", startTime: "2026-05-18T19:30:00.000Z" }],
        { locale: "not a locale!" }
      );
      expect(plain(row!["localDateTime"])).toBe("Mon, May 18, 7:30 PM");
    });

    it("omits it for an unparseable time or unknown zone without failing", async () => {
      const [bad] = await rows("list_today_reservations", [{ id: "r1", startTime: "soon" }]);
      expect(bad).not.toHaveProperty("localDateTime");
      const [zoneless] = await rows(
        "list_today_reservations",
        [{ id: "r1", startTime: "2026-05-18T19:30:00.000Z" }],
        { timeZone: "Not/AZone" }
      );
      expect(zoneless).not.toHaveProperty("localDateTime");
    });

    it("an empty list yields no rows and no error", async () => {
      api.reservations.list.mockResolvedValue(page([]));
      const tools = createAgentTools(log, api as never, { venueId: "v1", locale: "fr-CA" });
      const result = await tools.list_today_reservations!.execute!({} as never, toolCtx);
      expect(result).toEqual({ reservations: [] });
    });
  });

  describe("hasVenueAccess fail-closed guard on direct-DB tools", () => {
    it("withholds venueId from memory and knowledge tools when hasVenueAccess is false or omitted", async () => {
      const memoryRepository = {
        list: vi.fn(),
        create: vi.fn(),
        delete: vi.fn(),
      };
      const knowledgeRepository = {
        list: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        search: vi.fn(),
      };

      for (const access of [false, undefined] as const) {
        const tools = createAgentTools(log, api as never, {
          venueId: "v1",
          userId: "u1",
          hasVenueAccess: access,
          memoryRepository: memoryRepository as never,
          knowledgeRepository: knowledgeRepository as never,
        });

        const memResult = (await tools.save_memory_note!.execute!(
          { content: "Allergic to shellfish" } as never,
          toolCtx
        )) as { error?: string };
        const kbResult = (await tools.search_venue_knowledge!.execute!(
          { query: "staff policy" } as never,
          toolCtx
        )) as { error?: string };

        expect(memResult.error).toMatch(/venue/i);
        expect(kbResult.error).toMatch(/venue/i);
      }

      expect(memoryRepository.create).not.toHaveBeenCalled();
      expect(knowledgeRepository.search).not.toHaveBeenCalled();
    });

    it("forwards venueId to memory and knowledge tools when hasVenueAccess is true", async () => {
      const memoryRepository = {
        list: vi.fn(),
        create: vi.fn().mockResolvedValue({ id: "mem-1", content: "Prefers patio" }),
        delete: vi.fn(),
      };
      const knowledgeRepository = {
        list: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        search: vi.fn().mockResolvedValue([{ id: "kb-1", title: "Dress code", content: "Smart" }]),
      };

      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        userId: "u1",
        hasVenueAccess: true,
        memoryRepository: memoryRepository as never,
        knowledgeRepository: knowledgeRepository as never,
      });

      await tools.save_memory_note!.execute!({ content: "Prefers patio" } as never, toolCtx);
      await tools.search_venue_knowledge!.execute!({ query: "dress code" } as never, toolCtx);

      expect(memoryRepository.create).toHaveBeenCalledTimes(1);
      expect(knowledgeRepository.search).toHaveBeenCalledTimes(1);
    });
  });
});
