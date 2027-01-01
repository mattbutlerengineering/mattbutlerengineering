import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import i18n from "i18next";
import { createElement } from "react";
import { I18nextProvider } from "react-i18next";
import type { TimeSlot, ReservationHold, Reservation, PublicVenueConfig } from "@mbe/types";
import { addDays, venueDate } from "../../utils/service-day.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { useBookingFlow, deriveStepKeys, MISSING_VENUE_SLUG_ERROR } from "./useBookingFlow.js";
import { ApiClientError } from "@mbe/api-client";
import enUS from "../../i18n/catalogs/en-US.json";

/** A 5xx the way `@mbe/api-client` raises it; the guest must see the house sentence, never `raw`. */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

/** A refusal the way `@mbe/api-client` raises it for the given status. */
function apiError(status: number, detail = "refused"): ApiClientError {
  return new ApiClientError(
    { type: "about:blank", title: "Refused", status, detail },
    "POST",
    "/public/v1/venues/the-oak-table/holds/hold-1/confirm"
  );
}

const mockSlot: TimeSlot = { time: "2026-05-20T18:00:00", available: true };
const mockSlot2: TimeSlot = { time: "2026-05-20T19:00:00", available: true };

const mockHold: ReservationHold = {
  id: "hold-1",
  venueId: "v1",
  tableId: "t1",
  date: "2026-05-20",
  startTime: "2026-05-20T18:00:00",
  endTime: "2026-05-20T20:00:00",
  partySize: 2,
  sessionId: "s1",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  createdAt: new Date().toISOString(),
};

const mockReservation: Reservation = {
  id: "res-123",
  date: "2026-05-20",
  startTime: "18:00",
  endTime: "20:00",
  partySize: 2,
  status: "CONFIRMED",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  guestName: "John Doe",
  guestEmail: "john@example.com",
  guestPhone: null,
  guestId: null,
  userId: null,
  occasion: null,
  seatingPreference: null,
  tableId: "t1",
  venueId: "v1",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const guestDetails = { name: "John Doe", email: "john@example.com", phone: "", notes: "" };

/** A venue's public config with no deposit ever configured — the harmless default. */
function makePublicVenueConfig(overrides?: Partial<PublicVenueConfig>): PublicVenueConfig {
  return {
    name: "The Oak Table",
    slug: "the-oak-table",
    ianaTimezone: "America/New_York",
    currencyCode: "USD",
    operatingHours: null,
    settings: {},
    deposit: {
      enabled: false,
      depositType: null,
      amountCents: null,
      freeCancellationHours: null,
      lateCancellationFeePercent: null,
      noShowFeePercent: null,
    },
    ...overrides,
  };
}

/** A venue's public deposit policy with deposits on — what `getPublicConfig` returns for a deposit venue. */
const ENABLED_PUBLIC_DEPOSIT: PublicVenueConfig["deposit"] = {
  enabled: true,
  depositType: "flat",
  amountCents: 2500,
  freeCancellationHours: 24,
  lateCancellationFeePercent: 50,
  noShowFeePercent: 100,
};

/** The venue's public config for a deposit venue; `deposit` overrides tweak the policy. */
function depositVenueConfig(
  deposit: Partial<PublicVenueConfig["deposit"]> = {}
): PublicVenueConfig {
  return makePublicVenueConfig({ deposit: { ...ENABLED_PUBLIC_DEPOSIT, ...deposit } });
}

/** A fake public api client — the injected seam. Defaults resolve harmlessly; override per test. */
function makeFakeApi() {
  return {
    availability: {
      // Authenticated staff route (/api/v1/availability/:venueId) — present so
      // tests can assert the widget never calls it; anonymous guests get a 401.
      getTimeSlots: vi.fn().mockResolvedValue([]),
      // Public, slug-scoped route (/public/v1/venues/:slug/availability).
      getPublicAvailability: vi.fn().mockResolvedValue({ data: [] }),
      // Public sister-venue overflow route (#13701, #13702).
      getOverflowAvailability: vi.fn().mockResolvedValue({ siblings: [] }),
      // Public closed-dates listing — what the calendar disables on first visit.
      getClosedDates: vi.fn().mockResolvedValue([]),
      // Choose Your Table: off by default so the flow holds straight away.
      getPublicTableMap: vi.fn().mockResolvedValue({ enabled: false, tables: [] }),
    },
    holds: {
      // Staff surface (/api/v1/holds) — present so tests can assert the widget
      // never touches it (#4487), never to be called.
      create: vi.fn().mockResolvedValue({ hold: mockHold, sessionId: "s1" }),
      confirm: vi
        .fn()
        .mockResolvedValue({ reservation: mockReservation, manageToken: "tok_test123" }),
      release: vi.fn().mockResolvedValue(undefined),
      // Public, slug-scoped surface (/public/v1/venues/:slug/holds) — what the
      // widget actually calls.
      createForVenue: vi.fn().mockResolvedValue({ hold: mockHold, sessionId: "s1" }),
      confirmForVenue: vi.fn().mockResolvedValue({
        reservation: mockReservation,
        manageToken: "tok_test123",
        depositRequired: false,
      }),
      releaseForVenue: vi.fn().mockResolvedValue(undefined),
      getSessionId: vi.fn().mockReturnValue("s1"),
    },
    venues: {
      getPublicConfig: vi.fn().mockResolvedValue(makePublicVenueConfig()),
    },
    reservations: {
      manageReservation: vi.fn(),
    },
  };
}

type FakeApi = ReturnType<typeof makeFakeApi>;

/** Slug every hold-exercising test runs under — the widget cannot hold without one (#4487). */
const DEFAULT_SLUG = "the-oak-table";

interface RenderBookingFlowOptions {
  /** Pass `null` to render with no slug at all (the misconfigured-embed case). */
  venueSlug?: string | null;
  stripePublishableKey?: string;
  venueTimezone?: string;
}

function renderBookingFlow(fakeApi: FakeApi, options: RenderBookingFlowOptions = {}) {
  const { venueSlug = DEFAULT_SLUG, stripePublishableKey, venueTimezone } = options;
  return renderHook(() =>
    useBookingFlow({
      api: fakeApi as unknown as BookingWidgetApiClient,
      venueSlug: venueSlug ?? undefined,
      stripePublishableKey,
      venueTimezone,
    })
  );
}

describe("useBookingFlow", () => {
  describe("initial state", () => {
    it("starts on date-party step", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      expect(result.current.state).toBe("date-party");
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("defaults selectedDate to today (#4981)", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      expect(result.current.data.selectedDate).toBe(venueDate(new Date()));
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("defaults selectedDate to today in the venue's timezone, not the device clock (#4981)", async () => {
      // 2026-01-01T04:30:00Z is still 2025-12-31 in America/Los_Angeles.
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T04:30:00Z"));
      try {
        const { result } = renderBookingFlow(makeFakeApi(), {
          venueTimezone: "America/Los_Angeles",
        });
        expect(result.current.data.selectedDate).toBe("2025-12-31");
        await act(async () => {
          await Promise.resolve();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("has empty initial data", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      const { data } = result.current;
      expect(data.selectedEndDate).toBeNull();
      expect(data.partySize).toBe(2);
      expect(data.slots).toEqual([]);
      expect(data.selectedSlot).toBeNull();
      expect(data.hold).toBeNull();
      expect(data.reservation).toBeNull();
      expect(data.depositConfig).toBeNull();
      expect(data.depositPaymentIntentId).toBeNull();
      expect(data.venueConfig).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("has no loading or error state initially", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      const { data } = result.current;
      expect(data.slotsLoading).toBe(false);
      expect(data.slotsError).toBeNull();
      expect(data.holdLoading).toBe(false);
      expect(data.holdError).toBeNull();
      expect(data.confirmLoading).toBe(false);
      expect(data.confirmError).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
    });
  });

  describe("date and party selection", () => {
    it("updates selectedDate", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      expect(result.current.data.selectedDate).toBe("2026-05-20");
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("updates selectedEndDate", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      act(() => result.current.actions.setSelectedEndDate("2026-05-22"));
      expect(result.current.data.selectedEndDate).toBe("2026-05-22");
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("updates partySize", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      act(() => result.current.actions.setPartySize(4));
      expect(result.current.data.partySize).toBe(4);
      await act(async () => {
        await Promise.resolve();
      });
    });
  });

  describe("transition: date-party -> time-slot (slot fetch owned by the hook)", () => {
    it("goToTimeSlot transitions step and fetches slots via the injected api client", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot, mockSlot2] });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());

      expect(result.current.state).toBe("time-slot");
      expect(fakeApi.availability.getPublicAvailability).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        partySize: 2,
      });
      // The staff route 401s for anonymous guests — the widget must never call it.
      expect(fakeApi.availability.getTimeSlots).not.toHaveBeenCalled();
      expect(result.current.data.slots).toEqual([mockSlot, mockSlot2]);
      expect(result.current.data.slotsLoading).toBe(false);
    });

    it("forwards preferred time and acceptable window while keeping all fallback slots visible (#13119)", async () => {
      const fakeApi = makeFakeApi();
      const fourPmFallback = { time: "2026-05-20T16:00:00", available: true };
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [fourPmFallback] });
      const { result } = renderBookingFlow(fakeApi);

      act(() => {
        result.current.actions.setSelectedDate("2026-05-20");
        result.current.actions.setPreferredTime("19:00");
        result.current.actions.setAcceptableWindowMinutes(30);
      });
      await act(async () => result.current.actions.goToTimeSlot());

      expect(fakeApi.availability.getPublicAvailability).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        partySize: 2,
        time: "19:00",
        windowMinutes: 30,
      });
      // Fallback slot outside the preferred window stays visible.
      expect(result.current.data.slots).toEqual([fourPmFallback]);
    });

    it("clears preferred time and resets acceptable window on resetFlow (#13119)", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);

      act(() => {
        result.current.actions.setPreferredTime("19:00");
        result.current.actions.setAcceptableWindowMinutes(60);
      });
      expect(result.current.data.preferredTime).toBe("19:00");
      expect(result.current.data.acceptableWindowMinutes).toBe(60);

      act(() => result.current.actions.resetFlow());
      expect(result.current.data.preferredTime).toBeNull();
      expect(result.current.data.acceptableWindowMinutes).toBe(30);
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("goToTimeSlot sets slotsLoading true while the fetch is pending", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockReturnValue(new Promise(() => {}));
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      act(() => result.current.actions.goToTimeSlot());

      expect(result.current.data.slotsLoading).toBe(true);
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("goToTimeSlot filters out unavailable slots", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({
        data: [mockSlot, { time: "2026-05-20T20:00:00", available: false }],
      });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());

      expect(result.current.data.slots).toEqual([mockSlot]);
    });

    it("goToTimeSlot sets slotsError when the fetch rejects", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockRejectedValue(
        serverError("GET", `/public/v1/venues/${DEFAULT_SLUG}/availability`)
      );
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());

      expect(result.current.data.slotsError).toBe(enUS.guestApiError.serverError);
      expect(result.current.data.slotsError).not.toContain("failed: 500");
      expect(result.current.data.slotsLoading).toBe(false);
    });

    it("goToTimeSlot without a venueSlug reports the dead end and calls no availability route", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi, { venueSlug: null });

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());

      expect(result.current.data.slotsError).toBe(MISSING_VENUE_SLUG_ERROR);
      expect(result.current.data.slotsLoading).toBe(false);
      expect(fakeApi.availability.getTimeSlots).not.toHaveBeenCalled();
      expect(fakeApi.availability.getPublicAvailability).not.toHaveBeenCalled();
    });

    it("goToTimeSlot clears selectedSlot", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.data.selectedSlot).toEqual(mockSlot);
      await act(async () => result.current.actions.goToTimeSlot());
      expect(result.current.data.selectedSlot).toBeNull();
    });
  });

  describe("transition: time-slot -> guest-details (Hold create owned by the hook)", () => {
    it("selectSlotAndHold sets holdLoading true while the create is pending", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.createForVenue.mockReturnValue(new Promise(() => {}));
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      void act(() => {
        result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.data.holdLoading).toBe(true);
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("selectSlotAndHold resolves: creates the hold via the api client, transitions to guest-details", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      // #4487: the hold goes through the slug-scoped public route, which
      // resolves the venue server-side — never the anonymous /api/v1/holds,
      // which now requires a JWT.
      expect(fakeApi.holds.create).not.toHaveBeenCalled();
      expect(fakeApi.holds.createForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        startTime: mockSlot.time,
        partySize: 2,
      });
      expect(result.current.data.hold).toEqual(mockHold);
      expect(result.current.data.selectedSlot).toEqual(mockSlot);
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.holdLoading).toBe(false);
      expect(result.current.data.holdError).toBeNull();
    });

    it("selectSlotAndHold rejects: sets holdError, stays on time-slot", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.createForVenue.mockRejectedValue(
        serverError("POST", "/public/v1/venues/the-oak-table/holds")
      );
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      expect(result.current.data.holdError).toBe(enUS.guestApiError.serverError);
      expect(result.current.data.holdError).not.toContain("failed: 500");
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.holdLoading).toBe(false);
    });

    // A widget embedded without a venueSlug has no hardened route to call.
    // It must surface that as an error rather than fall back to the
    // now-authenticated /api/v1/holds and 401 (#4487).
    it("selectSlotAndHold without a venueSlug errors instead of calling the staff route", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi, { venueSlug: null });

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      expect(fakeApi.holds.create).not.toHaveBeenCalled();
      expect(fakeApi.holds.createForVenue).not.toHaveBeenCalled();
      expect(result.current.data.holdError).not.toBeNull();
      expect(result.current.data.hold).toBeNull();
      expect(result.current.data.holdLoading).toBe(false);
    });
  });

  describe("Choose Your Table step (#12506)", () => {
    const freeTable = {
      id: "t9",
      name: "Window 9",
      shapeMetadata: null,
      capacity: 4,
      features: ["window"],
      available: true,
    };

    function conflict(): ApiClientError {
      return new ApiClientError(
        { type: "about:blank", title: "Conflict", status: 409, detail: "Table is not available" },
        "POST",
        "/public/v1/venues/the-oak-table/holds"
      );
    }

    it("pauses when the free table takes more than its seats (#14481)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [{ ...freeTable, capacity: 1 }],
      });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.data.tableChoice?.tables).toHaveLength(1);
      expect(fakeApi.holds.createForVenue).not.toHaveBeenCalled();
    });

    it("pauses on the table choice when the venue enables it and a table is free", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [freeTable],
      });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      expect(fakeApi.availability.getPublicTableMap).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        time: mockSlot.time,
        partySize: 2,
      });
      expect(fakeApi.holds.createForVenue).not.toHaveBeenCalled();
      expect(result.current.data.tableChoice?.tables).toEqual([freeTable]);
      expect(result.current.state).toBe("time-slot");
    });

    it("skips the step when the toggle is off, with no hold delay", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.data.tableChoice).toBeNull();
      expect(result.current.state).toBe("guest-details");
    });

    it("skips the step when no free table fits the party", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [{ ...freeTable, available: false }],
      });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.state).toBe("guest-details");
    });

    it("falls back to any table when the map request fails", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicTableMap.mockRejectedValue(new Error("boom"));
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(fakeApi.holds.createForVenue).toHaveBeenCalledTimes(1);
      expect(result.current.state).toBe("guest-details");
    });

    it("keeps serverRequiresBaseDeposit false when a paid table triggers payment on a configured-but-disabled venue (#12876)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue({
        name: "The Oak Table",
        slug: DEFAULT_SLUG,
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: false,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [{ ...freeTable, upgradeFeeCents: 1500 }],
      });

      const { result } = renderBookingFlow(fakeApi, { stripePublishableKey: "pk_test_123" });
      await waitFor(() => expect(result.current.data.depositConfig).not.toBeNull());
      expect(result.current.data.depositRequired).toBe(false);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.chooseTable(freeTable.id);
      });

      expect(result.current.data.selectedTableUpgradeFeeCents).toBe(1500);
      expect(result.current.data.depositRequired).toBe(true);
      expect(result.current.data.serverRequiresBaseDeposit).toBe(false);

      await act(async () => {
        await result.current.actions.confirmReservation({
          name: "Ada Guest",
          email: "ada@example.com",
          phone: "",
          notes: "",
        });
      });

      expect(result.current.state).toBe("payment");
      expect(result.current.data.serverRequiresBaseDeposit).toBe(false);
    });

    it("preserves upgrade-fee depositRequired when a slow venue config resolves after HOLD_SUCCESS", async () => {
      let resolveConfig!: (value: unknown) => void;
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveConfig = resolve;
          })
      );
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [{ ...freeTable, upgradeFeeCents: 1500 }],
      });

      const { result } = renderBookingFlow(fakeApi, { stripePublishableKey: "pk_test_123" });
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.chooseTable(freeTable.id);
      });
      expect(result.current.data.selectedTableUpgradeFeeCents).toBe(1500);
      expect(result.current.data.depositRequired).toBe(true);

      await act(async () => {
        resolveConfig({
          name: "The Oak Table",
          slug: DEFAULT_SLUG,
          ianaTimezone: "UTC",
          currencyCode: "USD",
          operatingHours: null,
          settings: {},
          deposit: {
            enabled: false,
            depositType: "flat",
            amountCents: 2500,
            freeCancellationHours: 24,
            lateCancellationFeePercent: 50,
            noShowFeePercent: 100,
          },
        });
      });

      expect(result.current.data.depositRequired).toBe(true);
      expect(result.current.data.serverRequiresBaseDeposit).toBe(false);
    });

    async function toChoice(fakeApi: FakeApi) {
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [freeTable],
      });
      const hook = renderBookingFlow(fakeApi);
      act(() => hook.result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => hook.result.current.actions.goToTimeSlot());
      await act(async () => {
        await hook.result.current.actions.selectSlotAndHold(mockSlot);
      });
      return hook;
    }

    it("choosing a table sends its tableId on the hold", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await toChoice(fakeApi);
      await act(async () => {
        await result.current.actions.chooseTable("t9");
      });
      expect(fakeApi.holds.createForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        startTime: mockSlot.time,
        partySize: 2,
        tableId: "t9",
      });
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.tableChoice).toBeNull();
    });

    it("Any table sends no tableId", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await toChoice(fakeApi);
      await act(async () => {
        await result.current.actions.chooseTable(null);
      });
      expect(fakeApi.holds.createForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-05-20",
        startTime: mockSlot.time,
        partySize: 2,
      });
    });

    it("a lost race refreshes the map, keeps the step open and sets the notice", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await toChoice(fakeApi);
      fakeApi.holds.createForVenue.mockRejectedValueOnce(conflict());
      fakeApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [{ ...freeTable, available: false }],
      });
      await act(async () => {
        await result.current.actions.chooseTable("t9");
      });
      expect(fakeApi.availability.getPublicTableMap).toHaveBeenCalledTimes(2);
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.tableChoice?.lostRace).toBe(true);
      expect(result.current.data.tableChoice?.tables[0]?.available).toBe(false);
      expect(result.current.data.holdLoading).toBe(false);
    });

    it("changing the party size clears a pending table choice", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await toChoice(fakeApi);
      act(() => result.current.actions.setPartySize(3));
      expect(result.current.data.tableChoice).toBeNull();
    });

    it("switching tables while a hold is in flight releases the stale hold and keeps the newer table", async () => {
      let resolveA!: (value: { hold: typeof mockHold }) => void;
      let resolveB!: (value: { hold: typeof mockHold }) => void;
      const holdA = new Promise<{ hold: typeof mockHold }>((resolve) => {
        resolveA = resolve;
      });
      const holdB = new Promise<{ hold: typeof mockHold }>((resolve) => {
        resolveB = resolve;
      });
      const fakeApi = makeFakeApi();
      const { result } = await toChoice(fakeApi);
      fakeApi.holds.createForVenue
        .mockImplementationOnce(() => holdA)
        .mockImplementationOnce(() => holdB);

      let pA!: Promise<void>;
      let pB!: Promise<void>;
      act(() => {
        pA = result.current.actions.chooseTable("t9");
      });
      await act(async () => {
        await Promise.resolve();
      });
      act(() => {
        pB = result.current.actions.chooseTable("t10");
      });

      await act(async () => {
        resolveB({ hold: { ...mockHold, id: "hold-b" } });
        await pB;
      });
      await act(async () => {
        resolveA({ hold: { ...mockHold, id: "hold-a" } });
        await pA;
      });

      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, "hold-a");
      expect(result.current.data.hold?.id).toBe("hold-b");
    });
  });

  describe("transition: guest-details -> confirmation (Hold confirm owned by the hook)", () => {
    it("confirmReservation sets confirmLoading true while pending", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockReturnValue(new Promise(() => {}));
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      void act(() => {
        result.current.actions.confirmReservation(guestDetails);
      });
      expect(result.current.data.confirmLoading).toBe(true);
    });

    it("confirmReservation resolves without deposit: confirms the hold via the api client, goes to confirmation", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(fakeApi.holds.confirm).not.toHaveBeenCalled();
      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id, {
        guestName: guestDetails.name,
        guestEmail: guestDetails.email,
        guestPhone: undefined,
        notes: undefined,
        locale: "en-US",
      });
      expect(result.current.data.reservation).toEqual(mockReservation);
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.confirmLoading).toBe(false);
      expect(result.current.data.confirmError).toBeNull();
    });

    it("confirmReservation records the guest's widget language on the booking (#8388)", async () => {
      const fakeApi = makeFakeApi();
      const french = i18n.createInstance();
      await french.init({ lng: "fr-CA", resources: {} });
      const { result } = renderHook(
        () =>
          useBookingFlow({
            api: fakeApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
          }),
        { wrapper: ({ children }) => createElement(I18nextProvider, { i18n: french }, children) }
      );

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledWith(
        DEFAULT_SLUG,
        mockHold.id,
        expect.objectContaining({ locale: "fr-CA" })
      );
    });

    it("confirmReservation rejects: sets confirmError, stays on guest-details", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockRejectedValue(
        serverError("POST", "/public/v1/venues/the-oak-table/holds/hold-1/confirm")
      );
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(result.current.data.confirmError).toBe(enUS.guestApiError.serverError);
      expect(result.current.data.confirmError).not.toContain("failed: 500");
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.confirmLoading).toBe(false);
    });

    it("confirmReservation ignores synchronous duplicate calls for the same hold and allows retry after failure", async () => {
      let rejectFirst!: (reason?: unknown) => void;
      const firstAttempt = new Promise<never>((_, reject) => {
        rejectFirst = reject;
      });
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue
        .mockImplementationOnce(() => firstAttempt)
        .mockResolvedValueOnce({ reservation: mockReservation, manageToken: "tok-1" });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      let p1!: Promise<void>;
      let p2!: Promise<void>;
      act(() => {
        p1 = result.current.actions.confirmReservation(guestDetails);
        p2 = result.current.actions.confirmReservation(guestDetails);
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(1);

      rejectFirst(serverError("POST", "/public/v1/venues/the-oak-table/holds/hold-1/confirm"));
      await act(async () => {
        await Promise.all([p1, p2]);
      });

      expect(result.current.data.confirmError).toBe(enUS.guestApiError.serverError);
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(2);
      expect(result.current.state).toBe("confirmation");
    });

    it("confirmReservation ignores a stale rejection after navigating back to time-slot", async () => {
      let rejectFirst!: (reason?: unknown) => void;
      const firstAttempt = new Promise<never>((_, reject) => {
        rejectFirst = reject;
      });
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockImplementationOnce(() => firstAttempt);
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      let p!: Promise<void>;
      act(() => {
        p = result.current.actions.confirmReservation(guestDetails);
      });
      await act(async () => {
        result.current.actions.goToTimeSlot();
      });

      rejectFirst(serverError("POST", "/public/v1/venues/the-oak-table/holds/hold-1/confirm"));
      await act(async () => {
        await p;
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.confirmError).toBeNull();
      expect(result.current.data.confirmLoading).toBe(false);
    });

    it("gives the next time a clean form after a refused confirm (#14337)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockRejectedValueOnce(
        serverError("POST", "/public/v1/venues/the-oak-table/holds/hold-1/confirm")
      );
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      expect(result.current.data.confirmError).not.toBeNull();

      await act(async () => result.current.actions.goToTimeSlot());
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });

      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.confirmError).toBeNull();
    });
  });

  describe("closure, pause and mid-booking closure notices", () => {
    function outsideAvailability(detail: string, reason = "closed"): ApiClientError {
      return new ApiClientError(
        {
          type: "about:blank",
          title: "Outside Availability",
          status: 422,
          detail,
          code: "outside-availability",
          reason,
        },
        "POST",
        "/public/v1/venues/the-oak-table/holds/hold-1/confirm"
      );
    }

    it("loads the closed dates for the next 60 days once, so the calendar knows them up front", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getClosedDates.mockResolvedValue([
        { date: "2026-12-24", closure: { message: "Closed for a private event" } },
      ]);
      const { result } = renderBookingFlow(fakeApi);

      await waitFor(() =>
        expect(result.current.data.closures).toEqual({
          "2026-12-24": "Closed for a private event",
        })
      );
      const today = venueDate(new Date());
      expect(fakeApi.availability.getClosedDates).toHaveBeenCalledTimes(1);
      expect(fakeApi.availability.getClosedDates).toHaveBeenCalledWith(DEFAULT_SLUG, {
        from: today,
        to: addDays(today, 60),
      });
    });

    it("records the feed's own lookahead as closedDatesCoverageEnd (#11476)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getClosedDates.mockResolvedValue([]);
      const { result } = renderBookingFlow(fakeApi);

      const today = venueDate(new Date());
      await waitFor(() =>
        expect(result.current.data.closedDatesCoverageEnd).toBe(addDays(today, 60))
      );
    });

    it("asks for closed dates without waiting for the venue config, and not again when it arrives (#10120)", async () => {
      const fakeApi = makeFakeApi();
      let resolveConfig: (config: PublicVenueConfig) => void = () => undefined;
      fakeApi.venues.getPublicConfig.mockReturnValue(
        new Promise<PublicVenueConfig>((resolve) => {
          resolveConfig = resolve;
        })
      );
      renderBookingFlow(fakeApi, { venueTimezone: "America/New_York" });

      // The config is still pending; the server clamps to the booking window.
      const today = venueDate(new Date(), "America/New_York");
      await waitFor(() =>
        expect(fakeApi.availability.getClosedDates).toHaveBeenCalledWith(DEFAULT_SLUG, {
          from: today,
          to: addDays(today, 60),
        })
      );

      act(() => resolveConfig(makePublicVenueConfig({ settings: { maxAdvanceBooking: 30 } })));
      await act(async () => {
        await Promise.resolve();
      });
      expect(fakeApi.availability.getClosedDates).toHaveBeenCalledTimes(1);
    });

    it("keeps the closed dates when a member's lead days arrive after the first request (#10120)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getClosedDates.mockResolvedValue([
        { date: "2026-12-24", closure: { message: "Private event" } },
      ]);
      const { result, rerender } = renderHook(
        ({ memberLeadDays }: { memberLeadDays: number }) =>
          useBookingFlow({
            api: fakeApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            memberLeadDays,
          }),
        { initialProps: { memberLeadDays: 0 } }
      );

      await waitFor(() => expect(result.current.data.closedDatesLoaded).toBe(true));
      rerender({ memberLeadDays: 7 });

      expect(fakeApi.availability.getClosedDates).toHaveBeenCalledTimes(1);
      expect(result.current.data.closedDatesLoaded).toBe(true);
      expect(result.current.data.closures).toEqual({ "2026-12-24": "Private event" });
    });

    it("keeps working from the lazy path when the closed-dates listing fails", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getClosedDates.mockRejectedValue(new Error("down"));
      const { result } = renderBookingFlow(fakeApi);

      await waitFor(() => expect(fakeApi.availability.getClosedDates).toHaveBeenCalled());
      expect(result.current.data.closures).toEqual({});
      expect(result.current.data.closedDatesLoaded).toBe(false);
    });

    it("marks the closed-dates feed loaded only once it succeeds (#9949)", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);

      expect(result.current.data.closedDatesLoaded).toBe(false);
      await waitFor(() => expect(result.current.data.closedDatesLoaded).toBe(true));
    });

    it("remembers a closed date and its message from the listing", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        closure: { message: "Closed for a private event" },
      });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));

      expect(result.current.data.closures).toEqual({
        "2026-05-20": "Closed for a private event",
      });
    });

    it("forgets a closure once the date lists no closure", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValueOnce({
        data: [],
        closure: { message: "Closed" },
      });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.closures["2026-05-20"]).toBe("Closed"));

      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot] });
      act(() => result.current.actions.goToDateParty());
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slots).toHaveLength(1));

      expect(result.current.data.closures).toEqual({});
    });

    it("keeps the paused notice from the listing", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        bookingPaused: { message: "Back at 9", phone: "(555) 123-4567" },
      });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));

      expect(result.current.data.bookingPaused).toEqual({
        message: "Back at 9",
        phone: "(555) 123-4567",
      });
    });

    it("a closure at confirm releases the hold, returns to the time step with the message and fresh times", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot2] });
      fakeApi.holds.confirmForVenue.mockRejectedValue(
        outsideAvailability("Closed for a private event")
      );
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      await waitFor(() => expect(result.current.data.slots).toEqual([mockSlot2]));
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.hold).toBeNull();
      expect(result.current.data.confirmError).toBeNull();
      expect(result.current.data.closedMidBooking).toEqual({
        message: "Closed for a private event",
        lostTime: mockSlot.time,
      });
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id);
    });

    it("a refusal that is not about the venue being closed keeps the guest on the details step", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockRejectedValue(
        outsideAvailability("This table is not available at this time.", "table_blocked")
      );
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.closedMidBooking).toBeNull();
      expect(result.current.data.confirmError).toBe("This table is not available at this time.");
    });

    it("other confirm failures keep the guest on the details step", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockRejectedValue(
        serverError("POST", "/public/v1/venues/the-oak-table/holds/hold-1/confirm")
      );
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });

      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.closedMidBooking).toBeNull();
    });
  });

  describe("deposit-config fetch (owned by the hook)", () => {
    it("fetches and maps the venue's public config to DepositConfig when venueSlug is provided", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(
        makePublicVenueConfig({
          currencyCode: "USD",
          deposit: {
            enabled: true,
            depositType: "flat",
            amountCents: 5000,
            freeCancellationHours: 24,
            lateCancellationFeePercent: 50,
            noShowFeePercent: 100,
          },
        })
      );

      const { result } = renderBookingFlow(fakeApi, { venueSlug: "the-oak-table" });

      await waitFor(() => expect(result.current.data.depositConfig).not.toBeNull());

      expect(fakeApi.venues.getPublicConfig).toHaveBeenCalledWith("the-oak-table");
      expect(result.current.data.depositConfig).toEqual({
        enabled: true,
        depositType: "flat",
        amountCents: 5000,
        currency: "usd",
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });
    });

    it("does not fetch deposit config when venueSlug is omitted", () => {
      const fakeApi = makeFakeApi();
      renderBookingFlow(fakeApi, { venueSlug: null });
      expect(fakeApi.venues.getPublicConfig).not.toHaveBeenCalled();
    });

    it("leaves depositConfig null when the venue never configured a deposit", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(makePublicVenueConfig());

      const { result } = renderBookingFlow(fakeApi, { venueSlug: "the-oak-table" });

      await waitFor(() => expect(fakeApi.venues.getPublicConfig).toHaveBeenCalled());
      expect(result.current.data.depositConfig).toBeNull();
    });

    it("stores the venue's full public config on data.venueConfig, even when no deposit was ever configured", async () => {
      const fakeApi = makeFakeApi();
      const venueConfig = makePublicVenueConfig();
      fakeApi.venues.getPublicConfig.mockResolvedValue(venueConfig);

      const { result } = renderBookingFlow(fakeApi, { venueSlug: "the-oak-table" });

      await waitFor(() => expect(result.current.data.venueConfig).not.toBeNull());
      expect(result.current.data.venueConfig).toEqual(venueConfig);
    });
  });

  describe("payment comes before confirmation (ADR-040)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** A deposit venue with Stripe set up, held and submitted: the flow is on the payment step. */
    async function toPayment(fakeApi: FakeApi, onHoldChange?: (info: unknown) => void) {
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig());
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: "the-oak-table",
          stripePublishableKey: "pk_test_abc",
          onHoldChange,
        })
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.data.depositConfig).not.toBeNull();
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      return result;
    }

    it("goes to payment with the hold kept and no booking confirmed", async () => {
      const fakeApi = makeFakeApi();
      const result = await toPayment(fakeApi);

      expect(result.current.state).toBe("payment");
      expect(fakeApi.holds.confirmForVenue).not.toHaveBeenCalled();
      expect(result.current.data.reservation).toBeNull();
      expect(result.current.data.hold?.id).toBe("hold-1");
      expect(result.current.data.guestDetails).toEqual(guestDetails);
    });

    it("keeps the hold releasable while the guest pays", async () => {
      const onHoldChange = vi.fn();
      await toPayment(makeFakeApi(), onHoldChange);

      expect(onHoldChange).toHaveBeenLastCalledWith({ holdId: "hold-1", sessionId: "s1" });
    });

    it("confirms the held booking once the card is authorised, then shows the confirmation", async () => {
      const fakeApi = makeFakeApi();
      const result = await toPayment(fakeApi);

      await act(async () => {
        await result.current.actions.handleDepositSuccess("pi_test_123");
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(1);
      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledWith(
        "the-oak-table",
        "hold-1",
        expect.objectContaining({ guestName: "John Doe", guestEmail: "john@example.com" })
      );
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.reservation).toEqual(mockReservation);
      expect(result.current.data.depositPaymentIntentId).toBe("pi_test_123");
      expect(result.current.data.hold).toBeNull();
    });

    it("retries the confirm while the webhook has not yet marked the deposit held", async () => {
      const fakeApi = makeFakeApi();
      const result = await toPayment(fakeApi);
      fakeApi.holds.confirmForVenue
        .mockRejectedValueOnce(apiError(402))
        .mockRejectedValueOnce(apiError(402))
        .mockResolvedValueOnce({
          reservation: mockReservation,
          manageToken: "tok_test123",
          depositRequired: false,
        });

      await act(async () => {
        const done = result.current.actions.handleDepositSuccess("pi_test_123");
        await vi.advanceTimersByTimeAsync(2_000);
        await done;
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(3);
      expect(result.current.state).toBe("confirmation");
    });

    it("stays on payment with a message when the booking cannot be confirmed after paying", async () => {
      const fakeApi = makeFakeApi();
      const result = await toPayment(fakeApi);
      fakeApi.holds.confirmForVenue.mockRejectedValue(apiError(402));

      await act(async () => {
        const done = result.current.actions.handleDepositSuccess("pi_test_123");
        await vi.advanceTimersByTimeAsync(10_000);
        await done;
      });

      expect(result.current.state).toBe("payment");
      expect(result.current.data.confirmError).toBe(
        "Your card was authorized, but we couldn't confirm the booking yet. Please try again in a moment."
      );
      expect(result.current.data.reservation).toBeNull();
    });

    it("ends the flow when the hold ran out before the booking could confirm", async () => {
      const fakeApi = makeFakeApi();
      const result = await toPayment(fakeApi);
      fakeApi.holds.confirmForVenue.mockRejectedValueOnce(apiError(410));

      await act(async () => {
        await result.current.actions.handleDepositSuccess("pi_test_123");
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.hold).toBeNull();
      expect(result.current.data.holdError).toBe(
        "Your hold has expired. Please select a new time."
      );
    });

    it("moves the hold's expiry to the one the server set when payment starts", async () => {
      const result = await toPayment(makeFakeApi());
      const extended = new Date(Date.now() + 20 * 60_000).toISOString();

      act(() => result.current.actions.handleHoldExtended(extended));

      expect(result.current.data.hold?.expiresAt).toBe(extended);
    });

    it("ends the flow when the hold expires during payment", async () => {
      const fakeApi = makeFakeApi();
      const shortHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: shortHold, sessionId: "s1" });
      const result = await toPayment(fakeApi);
      expect(result.current.state).toBe("payment");
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot2] });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.hold).toBeNull();
      expect(result.current.data.holdError).toBe(
        "Your hold has expired. Please select a new time."
      );
      expect(result.current.data.slots).toEqual([mockSlot2]);
    });

    it("does not expire the hold on the client timer while paid confirmation is in flight", async () => {
      const fakeApi = makeFakeApi();
      const shortHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 1_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: shortHold, sessionId: "s1" });
      let resolveConfirm!: (value: { reservation: Reservation }) => void;
      fakeApi.holds.confirmForVenue.mockImplementation(
        () =>
          new Promise<{ reservation: Reservation }>((resolve) => {
            resolveConfirm = resolve;
          })
      );
      const result = await toPayment(fakeApi);

      let confirmPromise!: Promise<void>;
      act(() => {
        confirmPromise = result.current.actions.handleDepositSuccess("pi_inflight");
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_500);
      });
      // Still waiting on the server — client timer must not abort an in-flight paid confirm.
      expect(result.current.state).toBe("payment");
      expect(result.current.data.hold?.id).toBe(shortHold.id);

      await act(async () => {
        resolveConfirm({ reservation: mockReservation });
        await confirmPromise;
      });
      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(1);
      expect(result.current.state).toBe("confirmation");
    });

    it("an extension keeps the hold alive past its original expiry", async () => {
      const fakeApi = makeFakeApi();
      const shortHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: shortHold, sessionId: "s1" });
      const result = await toPayment(fakeApi);

      act(() =>
        result.current.actions.handleHoldExtended(new Date(Date.now() + 600_000).toISOString())
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(result.current.state).toBe("payment");
      expect(result.current.data.hold).not.toBeNull();
    });
  });

  describe("confirmReservation server deposit verdict (owned by the hook)", () => {
    async function confirmWith(fakeApi: FakeApi, stripe: string | undefined, venuePhone?: string) {
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: "the-oak-table",
          ...(stripe ? { stripePublishableKey: stripe } : {}),
          venuePhone,
        })
      );
      await waitFor(() => expect(result.current.data.depositConfig).not.toBeNull());
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      return result;
    }

    it("a server-required deposit overrides a disabled venue policy: the 402 sends the guest to payment, hold kept", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig({ enabled: false }));
      fakeApi.holds.confirmForVenue.mockRejectedValue(apiError(402));

      const result = await confirmWith(fakeApi, "pk_test_abc");

      expect(result.current.state).toBe("payment");
      expect(result.current.data.hold?.id).toBe("hold-1");
      expect(result.current.data.reservation).toBeNull();
      expect(result.current.stepKeys).toContain("payment");
      const index = result.current.currentStepIndex;
      expect(index).toBeGreaterThanOrEqual(0);
      expect(result.current.stepKeys[index]).toBe("payment");
    });

    it("no server-required deposit at a venue with a disabled policy: stepKeys stays deposit-free", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig({ enabled: false }));

      const result = await confirmWith(fakeApi, "pk_test_abc");

      expect(result.current.state).toBe("confirmation");
      expect(result.current.stepKeys).not.toContain("payment");
    });

    it("refuses online and shows the venue phone when a deposit is owed but Stripe is not configured", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig({ enabled: false }));
      fakeApi.holds.confirmForVenue.mockRejectedValue(apiError(402));

      const result = await confirmWith(fakeApi, undefined, "+1 555 0100");

      expect(result.current.state).toBe("guest-details");
      expect(result.current.stepKeys).not.toContain("payment");
      expect(result.current.data.confirmError).toContain("+1 555 0100");
      expect(result.current.data.reservation).toBeNull();
    });

    it("still refuses without a phone to show when the venue has none on file", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig({ enabled: false }));
      fakeApi.holds.confirmForVenue.mockRejectedValue(apiError(402));

      const result = await confirmWith(fakeApi, undefined);

      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.confirmError).toBe(
        "This booking needs a deposit that can't be taken online. Please contact the venue to reserve."
      );
    });
  });

  describe("step-set derivation (single source of truth)", () => {
    it("stepKeys excludes payment and currentStepIndex is valid before any deposit is resolved", async () => {
      const { result } = renderBookingFlow(makeFakeApi());
      expect(result.current.stepKeys).not.toContain("payment");
      expect(result.current.currentStepIndex).toBe(result.current.stepKeys.indexOf("date-party"));
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("confirmReservation with a deposit config resolves stepKeys to include payment with a valid index", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig());
      const { result } = renderBookingFlow(fakeApi, {
        venueSlug: "the-oak-table",
        stripePublishableKey: "pk_test_abc",
      });
      await waitFor(() => expect(result.current.data.depositConfig).not.toBeNull());
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      expect(result.current.state).toBe("payment");
      expect(result.current.stepKeys).toContain("payment");
      expect(result.current.currentStepIndex).toBe(result.current.stepKeys.indexOf("payment"));
      expect(result.current.currentStepIndex).toBeGreaterThanOrEqual(0);
    });

    it("confirmReservation without a deposit keeps stepKeys deposit-free", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      expect(result.current.state).toBe("confirmation");
      expect(result.current.stepKeys).not.toContain("payment");
      // "confirmation" itself isn't a step-indicator entry (the widget hides
      // the indicator on that screen) — -1 here is expected, not a bug.
      expect(result.current.currentStepIndex).toBe(-1);
    });

    it("SET_DEPOSIT_CONFIG with an enabled policy but no stripePublishableKey keeps the provisional verdict deposit-free, agreeing with the confirm-time verdict", async () => {
      // Stripe isn't configured for this venue (no stripePublishableKey), so
      // effectiveDepositPolicy would return null at confirm time regardless of
      // the venue's general policy. The provisional guess set by
      // SET_DEPOSIT_CONFIG must agree — promising a 4th "payment" step here,
      // only to retract it at confirm, is the bug this test guards against.
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig());
      const { result } = renderBookingFlow(fakeApi, { venueSlug: "the-oak-table" });
      await waitFor(() => expect(fakeApi.venues.getPublicConfig).toHaveBeenCalled());
      await waitFor(() => expect(result.current.data.depositConfig).not.toBeNull());

      expect(result.current.data.depositRequired).toBe(false);
      expect(result.current.stepKeys).not.toContain("payment");
      expect(result.current.stepKeys).toHaveLength(3);
    });
  });

  describe("backward navigation and Hold release (owned by the hook)", () => {
    it("goToDateParty from time-slot clears slot and slots", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot] });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      expect(result.current.data.slots).toEqual([mockSlot]);
      act(() => result.current.actions.goToDateParty());
      expect(result.current.state).toBe("date-party");
      expect(result.current.data.selectedSlot).toBeNull();
      expect(result.current.data.slots).toEqual([]);
    });

    it("goToDateParty releases the hold via the api client when a hold exists", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      act(() => result.current.actions.goToDateParty());
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, "hold-1");
      expect(result.current.data.hold).toBeNull();
    });

    it("goToTimeSlot from guest-details releases the hold via the api client", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.goToTimeSlot();
      });
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, "hold-1");
      expect(result.current.state).toBe("time-slot");
    });

    it("discards a hold that resolves after the guest has already gone Back", async () => {
      const fakeApi = makeFakeApi();
      let finishHold: ((value: { hold: ReservationHold }) => void) | undefined;
      fakeApi.holds.createForVenue.mockImplementation(
        () =>
          new Promise<{ hold: ReservationHold }>((resolve) => {
            finishHold = resolve;
          })
      );
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        result.current.actions.goToTimeSlot();
      });

      let pending: Promise<boolean> | undefined;
      act(() => {
        pending = result.current.actions.selectSlotAndHold(mockSlot);
      });
      await waitFor(() => expect(fakeApi.holds.createForVenue).toHaveBeenCalled());
      await act(async () => {
        result.current.actions.goToTimeSlot();
      });
      await act(async () => {
        finishHold?.({ hold: mockHold });
        await pending;
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.hold).toBeNull();
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id);
    });
  });

  describe("hold-expiry timer (owned by the hook, not the component)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("expires the hold and reloads availability via the api client once the timer passes expiresAt", async () => {
      const fakeApi = makeFakeApi();
      const soonToExpireHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: soonToExpireHold, sessionId: "s1" });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.data.hold).toEqual(soonToExpireHold);

      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot2] });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });

      expect(result.current.data.hold).toBeNull();
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.holdError).toBe(
        "Your hold has expired. Please select a new time."
      );
      expect(result.current.data.slots).toEqual([mockSlot2]);
    });

    it("does not run the expiry timer when no hold is held", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(fakeApi.availability.getPublicAvailability).not.toHaveBeenCalled();
      expect(result.current.state).toBe("date-party");
    });

    it("EXPIRE_HOLD preserves guestDetails so the guest doesn't have to retype them", async () => {
      const fakeApi = makeFakeApi();
      const soonToExpireHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: soonToExpireHold, sessionId: "s1" });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      act(() => result.current.actions.setGuestDetails(guestDetails));
      expect(result.current.data.guestDetails).toEqual(guestDetails);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.guestDetails).toEqual(guestDetails);
    });
  });

  describe("a consumed hold cannot expire (#6389)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** Holds (expiring in 5s) then confirms; the reservation exists once this resolves. */
    async function confirmWithShortHold() {
      const fakeApi = makeFakeApi();
      const shortHold: ReservationHold = {
        ...mockHold,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
      fakeApi.holds.createForVenue.mockResolvedValue({ hold: shortHold, sessionId: "s1" });
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      return { fakeApi, result };
    }

    it("stays on confirmation after the original expiresAt passes", async () => {
      const { fakeApi, result } = await confirmWithShortHold();
      expect(result.current.state).toBe("confirmation");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.holdError).toBeNull();
      expect(fakeApi.availability.getPublicAvailability).not.toHaveBeenCalled();
    });
  });

  describe("headless orchestration: slots -> Hold -> confirm through the hook (no component render)", () => {
    it("drives the full guest flow via a fake api client injected as a dependency", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot] });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.slots).toEqual([mockSlot]);

      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.hold).toEqual(mockHold);

      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.reservation).toEqual(mockReservation);
    });

    it("Waitlist branch: no slot available routes to waitlist-join, still driven headlessly", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      const { result } = renderBookingFlow(fakeApi);

      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => result.current.actions.goToTimeSlot());
      expect(result.current.data.slots).toEqual([]);

      act(() => result.current.actions.goToWaitlistJoin());
      expect(result.current.state).toBe("waitlist-join");

      act(() =>
        result.current.actions.handleWaitlistJoined({
          statusToken: "tok-1",
          position: 3,
          estimatedWaitMinutes: 20,
        })
      );
      expect(result.current.state).toBe("waitlist-confirmation");
      expect(result.current.data.waitlistResult).toEqual({
        statusToken: "tok-1",
        position: 3,
        estimatedWaitMinutes: 20,
      });
    });
  });

  describe("new booking reset", () => {
    it("resetFlow resets all state to initial", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => result.current.actions.setSelectedDate("2026-05-20"));
      act(() => result.current.actions.setPartySize(4));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      act(() => result.current.actions.resetFlow());
      expect(result.current.state).toBe("date-party");
      expect(result.current.data.selectedDate).toBe(venueDate(new Date()));
      expect(result.current.data.selectedEndDate).toBeNull();
      expect(result.current.data.partySize).toBe(2);
      expect(result.current.data.slots).toEqual([]);
      expect(result.current.data.selectedSlot).toBeNull();
      expect(result.current.data.hold).toBeNull();
      expect(result.current.data.reservation).toBeNull();
      expect(result.current.data.slotsError).toBeNull();
      expect(result.current.data.holdError).toBeNull();
      expect(result.current.data.confirmError).toBeNull();
      expect(result.current.data.depositPaymentIntentId).toBeNull();
    });

    it("resetFlow keeps the venue's config, deposit policy and closed dates (#9970)", async () => {
      const closedDay = addDays(venueDate(new Date()), 3);
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue(depositVenueConfig({ amountCents: 2500 }));
      fakeApi.availability.getClosedDates.mockResolvedValue([
        { date: closedDay, closure: { message: "Private event" } },
      ]);
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          stripePublishableKey: "pk_test_123",
        })
      );
      await waitFor(() => expect(result.current.data.closedDatesLoaded).toBe(true));
      expect(result.current.data.depositRequired).toBe(true);
      const venueConfig = result.current.data.venueConfig;
      const depositConfig = result.current.data.depositConfig;

      act(() => result.current.actions.setSelectedDate(addDays(venueDate(new Date()), 1)));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation(guestDetails);
      });
      act(() => result.current.actions.resetFlow());

      expect(result.current.data.venueConfig).toBe(venueConfig);
      expect(result.current.data.venueConfigSettled).toBe(true);
      expect(result.current.data.depositConfig).toBe(depositConfig);
      expect(result.current.data.depositRequired).toBe(true);
      expect(result.current.data.closedDatesLoaded).toBe(true);
      expect(result.current.data.closures).toEqual({ [closedDay]: "Private event" });
      expect(result.current.data.closedDatesCoverageEnd).toBe(addDays(venueDate(new Date()), 60));
      // The guest's own draft is still cleared.
      expect(result.current.data.reservation).toBeNull();
      expect(result.current.data.guestDetails).toEqual({
        name: "",
        email: "",
        phone: "",
        notes: "",
      });
    });
  });

  describe("back-forward cache restore of the confirmation", () => {
    async function reachConfirmation(fakeApi: FakeApi) {
      const view = renderBookingFlow(fakeApi);
      act(() => view.result.current.actions.setSelectedDate("2026-05-20"));
      await act(async () => {
        await view.result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await view.result.current.actions.confirmReservation(guestDetails);
      });
      return view;
    }

    function showPage(persisted: boolean) {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      act(() => {
        window.dispatchEvent(event);
      });
    }

    it("marks the confirmation stale on pagehide without calling the API", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await reachConfirmation(fakeApi);
      expect(result.current.state).toBe("confirmation");

      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });

      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.confirmationRevalidating).toBe(true);
      expect(result.current.data.reservation?.status).toBe("CONFIRMED");
      expect(fakeApi.reservations.manageReservation).not.toHaveBeenCalled();
    });

    it("replaces the frozen confirmation with the cancelled reservation on a persisted pageshow", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.reservations.manageReservation.mockResolvedValue({
        reservation: {
          id: mockReservation.id,
          date: "2026-05-21",
          startTime: "2026-05-21T19:30:00.000Z",
          endTime: "2026-05-21T21:00:00.000Z",
          partySize: 4,
          guestName: "John Doe",
          guestEmail: "john@example.com",
          status: "CANCELLED",
          notes: "window seat",
        },
        venue: null,
      });
      const { result } = await reachConfirmation(fakeApi);

      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      showPage(true);

      await waitFor(() => {
        expect(result.current.data.reservation?.status).toBe("CANCELLED");
      });
      expect(fakeApi.reservations.manageReservation).toHaveBeenCalledWith("tok_test123");
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.confirmationRevalidating).toBe(false);
      expect(result.current.data.reservation?.startTime).toBe("2026-05-21T19:30:00.000Z");
      expect(result.current.data.reservation?.date).toBe("2026-05-21");
      expect(result.current.data.reservation?.partySize).toBe(4);
      expect(result.current.data.reservation?.notes).toBe("window seat");
      expect(result.current.data.reservation?.guestPhone).toBe(mockReservation.guestPhone);
    });

    it("keeps a still-confirmed reservation and adopts the updated time", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.reservations.manageReservation.mockResolvedValue({
        reservation: {
          id: mockReservation.id,
          date: mockReservation.date,
          startTime: "2026-05-20T19:30:00.000Z",
          endTime: "2026-05-20T21:00:00.000Z",
          partySize: mockReservation.partySize,
          guestName: mockReservation.guestName,
          guestEmail: mockReservation.guestEmail,
          status: "CONFIRMED",
          notes: null,
        },
        venue: null,
      });
      const { result } = await reachConfirmation(fakeApi);
      showPage(true);
      await waitFor(() => {
        expect(result.current.data.reservation?.startTime).toBe("2026-05-20T19:30:00.000Z");
      });
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.reservation?.status).toBe("CONFIRMED");
      expect(result.current.data.confirmationRevalidating).toBe(false);
    });

    it("does not refetch when the page was not restored from the back-forward cache", async () => {
      const fakeApi = makeFakeApi();
      const { result } = await reachConfirmation(fakeApi);
      showPage(false);
      expect(fakeApi.reservations.manageReservation).not.toHaveBeenCalled();
      expect(result.current.state).toBe("confirmation");
      expect(result.current.data.reservation?.startTime).toBe(mockReservation.startTime);
      expect(result.current.data.confirmationRevalidating).toBe(false);
    });

    it("leaves an in-progress booking alone on pagehide", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderBookingFlow(fakeApi);
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(result.current.state).toBe("date-party");
      expect(fakeApi.reservations.manageReservation).not.toHaveBeenCalled();
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("starts a fresh booking when the refetch fails, instead of keeping the stale confirmation", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.reservations.manageReservation.mockRejectedValue(new Error("offline"));
      const { result } = await reachConfirmation(fakeApi);
      showPage(true);
      await waitFor(() => {
        expect(result.current.state).toBe("date-party");
      });
      expect(result.current.data.reservation).toBeNull();
      expect(result.current.data.confirmationRevalidating).toBe(false);
    });

    it("ignores a late refetch after the guest starts another reservation", async () => {
      const fakeApi = makeFakeApi();
      let resolveFetch: (value: unknown) => void = () => undefined;
      fakeApi.reservations.manageReservation.mockReturnValue(
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
      );
      const { result } = await reachConfirmation(fakeApi);
      showPage(true);
      expect(result.current.data.confirmationRevalidating).toBe(true);
      act(() => {
        result.current.actions.resetFlow();
      });
      expect(result.current.state).toBe("date-party");
      await act(async () => {
        resolveFetch({
          reservation: {
            id: mockReservation.id,
            date: mockReservation.date,
            startTime: "2026-05-20T19:30:00.000Z",
            endTime: mockReservation.endTime,
            partySize: mockReservation.partySize,
            guestName: mockReservation.guestName,
            guestEmail: mockReservation.guestEmail,
            status: "CANCELLED",
            notes: null,
          },
          venue: null,
        });
      });
      expect(result.current.state).toBe("date-party");
      expect(result.current.data.reservation).toBeNull();
    });

    it("drops a confirmation that has no manage token, so Back cannot restore it", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.holds.confirmForVenue.mockResolvedValue({
        reservation: mockReservation,
        manageToken: null,
        depositRequired: false,
      });
      const { result } = await reachConfirmation(fakeApi);
      expect(result.current.data.manageToken).toBeNull();
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(result.current.state).toBe("date-party");
      expect(result.current.data.reservation).toBeNull();
    });
  });

  describe("deriveStepKeys (pure, testable without full render)", () => {
    it("excludes payment when no deposit is required", () => {
      expect(deriveStepKeys(false)).not.toContain("payment");
    });

    it("includes payment when a deposit is required", () => {
      expect(deriveStepKeys(true)).toContain("payment");
    });
  });

  describe("payment escape hatch and occasion/seating threading (#12869)", () => {
    it("forwards occasion and seatingPreference when confirming a hold", async () => {
      const fakeApi = makeFakeApi();
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
        })
      );

      act(() => result.current.actions.setSelectedDate("2026-06-01"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));

      await act(() =>
        result.current.actions.confirmReservation({
          name: "Jane Doe",
          email: "jane@example.com",
          phone: "",
          notes: "Window please",
          occasion: "anniversary",
          seatingPreference: "window",
        })
      );

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id, {
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
        guestPhone: undefined,
        notes: "Window please",
        occasion: "anniversary",
        seatingPreference: "window",
        locale: "en-US",
      });
    });

    it("returns from payment to guest-details without dropping the active hold", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue({
        name: "Test Venue",
        slug: DEFAULT_SLUG,
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: true,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          stripePublishableKey: "pk_test_123",
        })
      );
      await waitFor(() => expect(result.current.data.depositRequired).toBe(true));

      act(() => result.current.actions.setSelectedDate("2026-06-01"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));
      await act(() =>
        result.current.actions.confirmReservation({
          name: "Jane Doe",
          email: "jane@example.com",
          phone: "",
          notes: "",
        })
      );
      expect(result.current.state).toBe("payment");

      act(() => result.current.actions.goToGuestDetails());
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.hold).toEqual(mockHold);
      expect(result.current.data.guestDetails.name).toBe("Jane Doe");
    });

    it("resets risky-guest 402 depositRequired override on Back so a non-risky email books without deposit (#12869)", async () => {
      const fakeApi = makeFakeApi();
      // Deposits disabled venue-wide, but amount configured so risky-guest override can trigger 402.
      fakeApi.venues.getPublicConfig.mockResolvedValue({
        name: "Test Venue",
        slug: DEFAULT_SLUG,
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: false,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      fakeApi.holds.confirmForVenue.mockRejectedValueOnce(apiError(402)).mockResolvedValueOnce({
        reservation: mockReservation,
        manageToken: "tok_clean",
        depositRequired: false,
      });

      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          stripePublishableKey: "pk_test_123",
        })
      );
      await waitFor(() => expect(result.current.data.venueConfigSettled).toBe(true));
      expect(result.current.data.depositRequired).toBe(false);

      act(() => result.current.actions.setSelectedDate("2026-06-01"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));

      // Risky guest hits 402 -> routed to payment with depositRequired: true
      await act(() =>
        result.current.actions.confirmReservation({
          name: "Risky Guest",
          email: "risky@example.com",
          phone: "",
          notes: "",
        })
      );
      expect(result.current.state).toBe("payment");
      expect(result.current.data.depositRequired).toBe(true);

      // Click Back -> depositRequired resets to provisional (false)
      act(() => result.current.actions.goToGuestDetails());
      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.depositRequired).toBe(false);

      // Submit a non-risky email -> confirms directly without sticking on payment
      await act(() =>
        result.current.actions.confirmReservation({
          name: "Clean Guest",
          email: "clean@example.com",
          phone: "",
          notes: "",
        })
      );
      expect(result.current.state).toBe("confirmation");
      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledTimes(2);
    });

    it("drops the paid amount when the guest starts another booking (#15456)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue({
        name: "Test Venue",
        slug: DEFAULT_SLUG,
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: true,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          stripePublishableKey: "pk_test_123",
        })
      );
      await waitFor(() => expect(result.current.data.depositRequired).toBe(true));

      act(() => result.current.actions.setSelectedDate("2026-06-01"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));
      await act(() =>
        result.current.actions.confirmReservation({
          name: "Jane Doe",
          email: "jane@example.com",
          phone: "",
          notes: "",
        })
      );

      act(() =>
        result.current.actions.setPaymentIntentSecret(mockHold.id, "pi_secret", "payment", 4000)
      );
      fakeApi.holds.confirmForVenue.mockResolvedValue({ reservation: { id: "res_paid" } });
      await act(() => result.current.actions.handleDepositSuccess("pi_paid"));
      expect(result.current.data.chargedDepositCents).toBe(4000);

      act(() => result.current.actions.goToTimeSlot());
      expect(result.current.data.chargedDepositCents).toBeNull();
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
    });

    it("hoists paymentIntentSecret across Back -> Forward and clears it on Cancel (#12869)", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.venues.getPublicConfig.mockResolvedValue({
        name: "Test Venue",
        slug: DEFAULT_SLUG,
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: true,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          stripePublishableKey: "pk_test_123",
        })
      );
      await waitFor(() => expect(result.current.data.depositRequired).toBe(true));

      act(() => result.current.actions.setSelectedDate("2026-06-01"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));
      await act(() =>
        result.current.actions.confirmReservation({
          name: "Jane Doe",
          email: "jane@example.com",
          phone: "",
          notes: "",
        })
      );

      // PaymentIntent created on hold
      act(() => result.current.actions.setPaymentIntentSecret(mockHold.id, "pi_secret_hold_1"));
      expect(result.current.data.paymentIntentSecret).toEqual({
        holdId: mockHold.id,
        clientSecret: "pi_secret_hold_1",
      });

      // Back to guest-details preserves hoisted secret for the same hold
      act(() => result.current.actions.goToGuestDetails());
      expect(result.current.data.paymentIntentSecret).toEqual({
        holdId: mockHold.id,
        clientSecret: "pi_secret_hold_1",
      });

      // Cancel to date-party clears hoisted secret
      act(() => result.current.actions.goToDateParty());
      expect(result.current.data.paymentIntentSecret).toBeNull();
    });
  });

  describe("prefill effect (#12949)", () => {
    it("releases an existing non-claimed hold, loads availability, and selects the matching timeSlot", async () => {
      const fakeApi = makeFakeApi();
      const targetSlot: TimeSlot = { time: "2026-12-25T19:00:00", available: true };
      const otherSlot: TimeSlot = { time: "2026-12-25T18:30:00", available: true };
      fakeApi.availability.getPublicAvailability.mockResolvedValue({
        data: [otherSlot, targetSlot],
      });

      const { result, rerender } = renderHook(
        ({
          prefill,
        }: {
          prefill: {
            key: string;
            date: string;
            partySize: number;
            timeSlot?: string;
            sectionId?: string | null;
          } | null;
        }) =>
          useBookingFlow({
            api: fakeApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            prefill,
          }),
        {
          initialProps: {
            prefill: null as {
              key: string;
              date: string;
              partySize: number;
              timeSlot?: string;
              sectionId?: string | null;
            } | null,
          },
        }
      );

      act(() => result.current.actions.setSelectedDate("2026-12-20"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      await act(() => result.current.actions.selectSlotAndHold(mockSlot));
      expect(result.current.data.hold?.id).toBe(mockHold.id);

      rerender({
        prefill: {
          key: "2026-12-25:4",
          date: "2026-12-25",
          partySize: 4,
          timeSlot: "2026-12-25T19:00:00",
          sectionId: "sec-patio",
        },
      });

      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id);
      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.selectedDate).toBe("2026-12-25");
      expect(result.current.data.partySize).toBe(4);
      expect(result.current.data.selectedSectionId).toBe("sec-patio");
      expect(result.current.data.selectedSlot).toEqual(targetSlot);

      // A time with no section lists the whole room, so the earlier filter goes (#14626).
      rerender({ prefill: { key: "any-section", date: "2026-12-25", partySize: 4 } });
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      expect(fakeApi.availability.getPublicAvailability).toHaveBeenLastCalledWith(DEFAULT_SLUG, {
        date: "2026-12-25",
        partySize: 4,
      });
      expect(result.current.data.selectedSectionId).toBeNull();
    });

    it("releases a hold that answers after another time was picked (#14628)", async () => {
      const fakeApi = makeFakeApi();
      let answer: (value: { hold: typeof mockHold }) => void = () => {};
      fakeApi.holds.createForVenue.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      type Picked = { key: string; date: string; partySize: number };
      const { result, rerender } = renderHook(
        ({ prefill }: { prefill: Picked | null }) =>
          useBookingFlow({
            api: fakeApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            prefill,
          }),
        { initialProps: { prefill: null as Picked | null } }
      );
      act(() => result.current.actions.setSelectedDate("2026-12-20"));
      act(() => result.current.actions.goToTimeSlot());
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      let pending: Promise<boolean> = Promise.resolve(true);
      act(() => {
        pending = result.current.actions.selectSlotAndHold(mockSlot);
      });
      await waitFor(() => expect(fakeApi.holds.createForVenue).toHaveBeenCalled());

      rerender({ prefill: { key: "picked", date: "2026-12-25", partySize: 4 } });
      await act(async () => {
        answer({ hold: mockHold });
        await pending;
      });

      expect(result.current.state).toBe("time-slot");
      expect(result.current.data.hold).toBeNull();
      expect(fakeApi.holds.releaseForVenue).toHaveBeenCalledWith(DEFAULT_SLUG, mockHold.id);
    });

    it.each([
      ["the venueTimezone prop", "America/New_York"],
      ["the fetched venue config", undefined],
    ])(
      "matches a prefilled wall time against instant slots in the venue zone from %s",
      async (_source, venueTimezone) => {
        const fakeApi = makeFakeApi();
        // 19:00 UTC is 14:00 in New York; 00:00 UTC the next day is 19:00 there.
        const utcLookalike: TimeSlot = { time: "2026-12-25T19:00:00Z", available: true };
        const venueSevenPm: TimeSlot = { time: "2026-12-26T00:00:00Z", available: true };
        fakeApi.availability.getPublicAvailability.mockResolvedValue({
          data: [utcLookalike, venueSevenPm],
        });

        type Prefill = { key: string; date: string; partySize: number; timeSlot?: string };
        const { result, rerender } = renderHook(
          ({ prefill }: { prefill: Prefill | null }) =>
            useBookingFlow({
              api: fakeApi as unknown as BookingWidgetApiClient,
              venueSlug: DEFAULT_SLUG,
              venueTimezone,
              prefill,
            }),
          { initialProps: { prefill: null as Prefill | null } }
        );
        await waitFor(() => expect(result.current.data.venueConfig).toBeTruthy());

        rerender({
          prefill: { key: "tz", date: "2026-12-25", partySize: 2, timeSlot: "19:00" },
        });

        await waitFor(() => expect(result.current.data.selectedSlot).toEqual(venueSevenPm));
      }
    );

    describe("after Back from a claimed table (#14335)", () => {
      const heldSlot: TimeSlot = { time: mockHold.startTime, available: true };

      async function backFromClaim(listed: TimeSlot[]) {
        const fakeApi = makeFakeApi();
        fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: listed });
        const api = {
          ...fakeApi,
          holds: { ...fakeApi.holds, setSessionId: vi.fn() },
          publicVenue: {
            claimSlotAlert: vi.fn().mockResolvedValue({
              hold: mockHold,
              sessionId: "s1",
              expiresAt: mockHold.expiresAt,
            }),
          },
        };
        const { result } = renderHook(() =>
          useBookingFlow({
            api: api as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            slotAlertClaimToken: "tok-claim",
          })
        );
        await waitFor(() => expect(result.current.state).toBe("guest-details"));
        await act(async () => result.current.actions.goToTimeSlotKeepingClaimHold());
        return { fakeApi, result };
      }

      it("keeps the held time listed when a section is chosen and then cleared", async () => {
        const { result } = await backFromClaim([]);
        expect(result.current.data.slots).toEqual([heldSlot]);

        await act(async () => result.current.actions.setSelectedSectionId("patio"));
        // The held table was not chosen for the patio.
        expect(result.current.data.slots).toEqual([]);
        await act(async () => result.current.actions.setSelectedSectionId(null));
        expect(result.current.data.slots).toEqual([heldSlot]);

        await act(async () => {
          await result.current.actions.selectSlotAndHold(heldSlot);
        });
        expect(result.current.state).toBe("guest-details");
        expect(result.current.data.selectedSlot).toEqual(heldSlot);
      });

      it("holds a new table when the same time is picked in another section", async () => {
        const { fakeApi, result } = await backFromClaim([heldSlot]);
        await act(async () => result.current.actions.setSelectedSectionId("patio"));
        await act(async () => {
          await result.current.actions.selectSlotAndHold(heldSlot);
        });
        expect(fakeApi.holds.createForVenue).toHaveBeenCalledOnce();
        expect(result.current.state).toBe("guest-details");
        expect(result.current.data.selectedSlot).toEqual(heldSlot);
      });
    });

    it("does not overwrite a claimed backfill hold", async () => {
      const fakeApi = makeFakeApi();
      const claimHold: ReservationHold = {
        ...mockHold,
        id: "claim-hold-1",
      };
      const extendedApi = {
        ...fakeApi,
        holds: { ...fakeApi.holds, setSessionId: vi.fn() },
        publicVenue: {
          claimSlotAlert: vi.fn().mockResolvedValue({
            hold: claimHold,
            sessionId: "claim-s1",
            expiresAt: claimHold.expiresAt,
          }),
        },
      };

      const { result, rerender } = renderHook(
        ({
          prefill,
        }: {
          prefill: { key: string; date: string; partySize: number; timeSlot?: string } | null;
        }) =>
          useBookingFlow({
            api: extendedApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            slotAlertClaimToken: "tok-claim",
            prefill,
          }),
        {
          initialProps: {
            prefill: null as {
              key: string;
              date: string;
              partySize: number;
              timeSlot?: string;
            } | null,
          },
        }
      );

      await waitFor(() => expect(result.current.data.isClaimedBackfillHold).toBe(true));
      expect(result.current.state).toBe("guest-details");

      rerender({
        prefill: {
          key: "2026-12-25:4",
          date: "2026-12-25",
          partySize: 4,
          timeSlot: "2026-12-25T19:00:00",
        },
      });

      expect(result.current.state).toBe("guest-details");
      expect(result.current.data.hold?.id).toBe("claim-hold-1");
      expect(fakeApi.holds.releaseForVenue).not.toHaveBeenCalled();
    });

    it("discards stale prefill availability responses and surfaces rejection errors", async () => {
      const fakeApi = makeFakeApi();
      let resolveFirst!: (val: { data: TimeSlot[] }) => void;
      const firstPromise = new Promise<{ data: TimeSlot[] }>((resolve) => {
        resolveFirst = resolve;
      });
      const secondSlot: TimeSlot = { time: "2026-12-26T20:00:00", available: true };
      fakeApi.availability.getPublicAvailability
        .mockReturnValueOnce(firstPromise)
        .mockResolvedValueOnce({ data: [secondSlot] });

      const { result, rerender } = renderHook(
        ({
          prefill,
        }: {
          prefill: { key: string; date: string; partySize: number; timeSlot?: string } | null;
        }) =>
          useBookingFlow({
            api: fakeApi as unknown as BookingWidgetApiClient,
            venueSlug: DEFAULT_SLUG,
            prefill,
          }),
        {
          initialProps: {
            prefill: {
              key: "first",
              date: "2026-12-25",
              partySize: 2,
              timeSlot: "2026-12-25T19:00:00",
            } as { key: string; date: string; partySize: number; timeSlot?: string } | null,
          },
        }
      );

      rerender({
        prefill: {
          key: "second",
          date: "2026-12-26",
          partySize: 3,
          timeSlot: "20:00",
        },
      });

      await waitFor(() => expect(result.current.data.slots).toEqual([secondSlot]));
      expect(result.current.data.selectedSlot).toEqual(secondSlot);

      await act(async () => {
        resolveFirst({ data: [{ time: "2026-12-25T19:00:00", available: true }] });
      });
      // Stale response must not overwrite second prefill's slots.
      expect(result.current.data.slots).toEqual([secondSlot]);

      fakeApi.availability.getPublicAvailability.mockRejectedValueOnce(
        serverError("GET", "/public/v1/venues/the-oak-table/availability")
      );
      rerender({
        prefill: {
          key: "third",
          date: "2026-12-27",
          partySize: 2,
        },
      });
      await waitFor(() => expect(result.current.data.slotsError).toBeTruthy());
      expect(result.current.data.slotsLoading).toBe(false);
    });
  });

  describe("sister-venue overflow (#13702)", () => {
    it("never calls getOverflowAvailability when primary venue has at least one open slot", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({
        data: [{ time: "2026-12-25T19:00:00Z", available: true }],
      });

      const { result } = renderBookingFlow(fakeApi);
      act(() => {
        result.current.actions.setSelectedDate("2026-12-25");
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });

      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      expect(fakeApi.availability.getOverflowAvailability).not.toHaveBeenCalled();
      expect(result.current.data.overflowSiblings).toEqual([]);
    });

    it("never calls getOverflowAvailability when date is closed or booking is paused", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValueOnce({
        data: [],
        closure: { message: "Holiday closure" },
      });

      const { result } = renderBookingFlow(fakeApi);
      act(() => {
        result.current.actions.setSelectedDate("2026-12-25");
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      expect(fakeApi.availability.getOverflowAvailability).not.toHaveBeenCalled();

      fakeApi.availability.getPublicAvailability.mockResolvedValueOnce({
        data: [],
        bookingPaused: { message: "Paused" },
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });
      await waitFor(() => expect(result.current.data.slotsLoading).toBe(false));
      expect(fakeApi.availability.getOverflowAvailability).not.toHaveBeenCalled();
    });

    it("fetches overflow siblings when primary venue returns zero open slots and uses preferredTime", async () => {
      const fakeApi = makeFakeApi();
      const sibling = {
        name: "Bistro East",
        slug: "bistro-east",
        ianaTimezone: "America/New_York",
        slots: ["2026-12-25T23:30:00Z"],
      };
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      fakeApi.availability.getOverflowAvailability.mockResolvedValue({ siblings: [sibling] });

      const { result } = renderBookingFlow(fakeApi);
      act(() => {
        result.current.actions.setSelectedDate("2026-12-25");
        result.current.actions.setPartySize(4);
        result.current.actions.setPreferredTime("18:30");
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });

      await waitFor(() => expect(result.current.data.overflowSiblings).toEqual([sibling]));
      expect(fakeApi.availability.getOverflowAvailability).toHaveBeenCalledWith(DEFAULT_SLUG, {
        date: "2026-12-25",
        partySize: 4,
        preferredTime: "18:30",
      });
    });

    it("defaults preferredTime to 19:00 and degrades silently when overflow API fails", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      fakeApi.availability.getOverflowAvailability.mockRejectedValue(new Error("500 Internal"));

      const { result } = renderBookingFlow(fakeApi);
      act(() => {
        result.current.actions.setSelectedDate("2026-12-25");
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });

      await waitFor(() =>
        expect(fakeApi.availability.getOverflowAvailability).toHaveBeenCalledWith(DEFAULT_SLUG, {
          date: "2026-12-25",
          partySize: 2,
          preferredTime: "19:00",
        })
      );
      expect(result.current.data.slotsError).toBeNull();
      expect(result.current.data.overflowSiblings).toEqual([]);
    });

    it("carries bookingSource='group_overflow' into confirmForVenue", async () => {
      const fakeApi = makeFakeApi();
      fakeApi.availability.getPublicAvailability.mockResolvedValue({ data: [mockSlot] });
      const { result } = renderHook(() =>
        useBookingFlow({
          api: fakeApi as unknown as BookingWidgetApiClient,
          venueSlug: DEFAULT_SLUG,
          bookingSource: "group_overflow",
        })
      );

      act(() => {
        result.current.actions.setSelectedDate("2026-12-25");
      });
      act(() => {
        result.current.actions.goToTimeSlot();
      });
      await waitFor(() => expect(result.current.data.slots).toEqual([mockSlot]));
      await act(async () => {
        await result.current.actions.selectSlotAndHold(mockSlot);
      });
      await act(async () => {
        await result.current.actions.confirmReservation({
          name: "Ada",
          email: "ada@example.com",
          phone: "555-0100",
          notes: "",
        });
      });

      expect(fakeApi.holds.confirmForVenue).toHaveBeenCalledWith(
        DEFAULT_SLUG,
        mockHold.id,
        expect.objectContaining({ source: "group_overflow" })
      );
    });
  });
});
