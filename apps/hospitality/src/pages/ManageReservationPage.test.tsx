import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within, act, cleanup } from "@testing-library/react";
import { ManageReservationPage } from "./ManageReservationPage.js";
import { evaluateCancellationQuote } from "../hooks/useCancellationQuote.js";
import React from "react";
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
  onlineManager,
} from "@tanstack/react-query";
import { formatLongDateWithYear, formatTimeIn } from "../utils/format.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import enUS from "../i18n/catalogs/en-US.json";
import {
  EMPTY_NOTES,
  TWO_LINE_DISPLAYED,
  TWO_LINE_NOTE,
  UNTRUSTED_NOTE,
} from "../test/special-requests-fixtures.js";

// Stand-in for the dialog (covered by its own suite): one button that reports a completed change.
vi.mock("../components/manage-reservation/ChangeBookingDialog.js", () => ({
  ChangeBookingDialog: ({
    onChanged,
    onClose,
  }: {
    onChanged: (r: unknown) => void;
    onClose: () => void;
  }) => (
    <div>
      <button type="button" onClick={() => onChanged({ partySize: 5 })}>
        mock-change-done
      </button>
      <button type="button" onClick={onClose}>
        mock-change-dismiss
      </button>
    </div>
  ),
}));

// Stand-in for the invite card (covered by its own suite): its summary fetch would otherwise
// consume the queued fetch responses these tests script.
vi.mock("../components/manage-reservation/PartyInviteCard.js", () => ({
  PartyInviteCard: ({ token }: { token: string }) => <div data-testid="party-invite">{token}</div>,
}));

vi.mock("../components/manage-reservation/GroupRecognitionCard.js", () => ({
  GroupRecognitionCard: ({ token }: { token: string }) => (
    <div data-testid="group-recognition">{token}</div>
  ),
}));

// Stand-in for the AI assistant card (covered by its own suite): its token list fetch would
// otherwise consume the queued fetch responses these tests script.
vi.mock("../components/manage-reservation/GuestAssistantCard.js", () => ({
  GuestAssistantCard: ({ token }: { token: string }) => (
    <div data-testid="guest-assistant">{token}</div>
  ),
}));

// Stubbed except in the "cancellation fee disclosure" suite below: the real hook fetches the
// venue policy via a second network call, which would consume these tests' queued fetch
// responses. `policy: null` matches today's default (no policy fetched) so every other test's
// behavior is unchanged.
const mockUseVenuePolicy = vi.fn();
vi.mock("../hooks/useVenuePolicy.js", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    useVenuePolicy: (slug: unknown) => mockUseVenuePolicy(slug),
  };
});

const mockBuildIcs = vi.fn();
vi.mock("../utils/ics.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    buildReservationIcs: (...args: unknown[]) => {
      mockBuildIcs(...args);
      return (actual.buildReservationIcs as (...a: unknown[]) => string)(...args);
    },
    downloadIcsFile: vi.fn(),
  };
});

const mockSearchParams = new URLSearchParams();
const mockSetSearchParams = vi.fn();
vi.mock("react-router", () => ({
  useSearchParams: () => [mockSearchParams, mockSetSearchParams],
}));

// ApiClient uses fetch internally. Stub it so we control responses and can
// assert on the URL pattern it calls (verifying ApiClient routing is used).
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function makeOkResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeErrorResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const validVenue = {
  id: "venue_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  phone: "+15035551234",
  modificationCutoffHours: null as number | null,
  maxPartySizeChange: null as number | null,
  // The manage route always sends this key, null when the venue has no note.
  tonightNote: null as string | null,
};

/** The fixtures' bookings are in June 2026: the page reads them before they are over. */
const BEFORE_BOOKINGS = new Date("2026-06-01T12:00:00.000Z");

const validReservation = {
  id: "res_1",
  date: "2026-06-15",
  startTime: "2026-06-15T19:00:00.000Z",
  endTime: "2026-06-15T21:00:00.000Z",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  status: "PENDING",
  notes: null as string | null,
};

function makeManagedPayload(
  overrides: {
    reservation?: Partial<typeof validReservation>;
    venue?: Partial<typeof validVenue> | null;
  } = {}
) {
  return {
    data: {
      reservation: { ...validReservation, ...overrides.reservation },
      venueCancellation: null,
      guestSignals: { late: 0, arrived: 0 },
      venue: overrides.venue === null ? null : { ...validVenue, ...overrides.venue },
    },
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    // The app turns focus rereads off by default; this page turns its own on.
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <ManageReservationPage />
    </Wrapper>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSearchParams.delete("token");
  mockSearchParams.delete("rebook");
  mockUseVenuePolicy.mockReturnValue({ policy: null, currencyCode: null, isLoading: false });
  vi.setSystemTime(BEFORE_BOOKINGS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ManageReservationPage", () => {
  describe("document title (#4973)", () => {
    it("sets a venue-specific reservation title once the reservation resolves", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();

      await waitFor(() => {
        expect(document.title).toBe("The Oak Table — Your reservation");
      });
    });
  });

  describe("no-access-link state (#4980)", () => {
    it("tells the guest to open the link from their email, without sending them to the vendor (#9951)", async () => {
      renderPage();
      expect(
        screen.getByRole("heading", { level: 1, name: "Open your reservation from your email" })
      ).toBeDefined();
      expect(
        screen.getByText(/use the link in your confirmation email.*contact the restaurant/i)
      ).toBeDefined();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(/matt butler engineering/i)).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
    });
  });

  describe("party invite (#8665)", () => {
    it("offers the invite card, authorised by the manage token, on an active booking", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      expect((await screen.findByTestId("party-invite")).textContent).toBe("valid-token-abc");
    });

    it("hides the invite card on a cancelled booking", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );
      renderPage();
      await screen.findByText("This reservation has been cancelled.");
      expect(screen.queryByTestId("party-invite")).toBeNull();
    });
  });

  describe("guest AI assistant (#13695)", () => {
    it("offers the assistant card, authorised by the manage token, on an active booking", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      expect((await screen.findByTestId("guest-assistant")).textContent).toBe("valid-token-abc");
    });

    it("hides the assistant card on a cancelled booking", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );
      renderPage();
      await screen.findByText("This reservation has been cancelled.");
      expect(screen.queryByTestId("guest-assistant")).toBeNull();
    });
  });

  it("routes reservation lookup through ApiClient — calls manage endpoint via structured URL", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

    renderPage();
    await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

    // ApiClient constructs the URL from baseUrl + path
    const calledUrl: string = mockFetch.mock.calls[0]![0] as string;
    expect(calledUrl).toContain("/public/v1/reservations/manage");
    expect(calledUrl).toContain("token=valid-token-abc");
  });

  describe("valid reservation (#4980)", () => {
    it("formats date and time instead of showing raw ISO values", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      const expectedDate = formatLongDateWithYear(validReservation.date);
      const expectedStart = formatTimeIn(validReservation.startTime, validVenue.ianaTimezone);
      const expectedEnd = formatTimeIn(validReservation.endTime, validVenue.ianaTimezone);

      expect(screen.getByText(expectedDate)).toBeDefined();
      expect(screen.getByText(`${expectedStart} – ${expectedEnd}`)).toBeDefined();
      expect(screen.queryByText(validReservation.date)).toBeNull();
      expect(screen.queryByText(validReservation.startTime)).toBeNull();
    });

    it("shows reservation details for valid token", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { notes: "Window seat please" } }))
      );

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Jane Doe")).toBeDefined();
      });
      expect(screen.getByText("The Oak Table")).toBeDefined();
      expect(screen.getByText("4 guests")).toBeDefined();
    });

    it("offers add-to-calendar links and a call-the-venue link (no dead end)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      expect(screen.getByRole("button", { name: "Apple or other calendar" })).toBeDefined();
      expect(screen.getByRole("link", { name: /google calendar/i })).toBeDefined();
      expect(screen.getByRole("link", { name: /outlook/i })).toBeDefined();
      const callLink = screen.getByRole("link", { name: /call the oak table/i });
      expect(callLink.getAttribute("href")).toBe(`tel:${validVenue.phone}`);
    });

    it("keeps the manage link in every calendar entry (#14779)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      const link = "/reservations/manage?token=valid-token-abc";
      const google = screen.getByRole<HTMLAnchorElement>("link", { name: /google calendar/i });
      expect(new URL(google.href).searchParams.get("details")).toContain(link);
      const outlook = screen.getByRole<HTMLAnchorElement>("link", { name: /outlook/i });
      expect(new URL(outlook.href).searchParams.get("body")).toContain(link);
      fireEvent.click(screen.getByRole("button", { name: "Apple or other calendar" }));
      expect(JSON.stringify(mockBuildIcs.mock.lastCall)).toContain(link);
    });

    it("cancels the reservation via the reused CancelReservationDialog", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));

      const dialog = await screen.findByRole("dialog");
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );

      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const cancelCall = mockFetch.mock.calls.find(
        (call) =>
          (call[1] as RequestInit | undefined)?.method === "DELETE" &&
          String(call[0]).includes("/public/v1/reservations/manage")
      );
      expect(cancelCall).toBeDefined();
      const headers = (cancelCall![1] as RequestInit).headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer valid-token-abc");
    });

    it("after a cancel: announces the cancellation (WCAG 4.1.3)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));

      const dialog = await screen.findByRole("dialog");
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );

      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const status = await screen.findByRole("status");
      expect(status.textContent).toMatch(/this reservation has been cancelled/i);
    });

    it("a change then a cancel in the same session announces the cancellation, not the stale change text", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /change booking/i }));
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));

      await waitFor(() => {
        expect(screen.getByRole("status").textContent).toMatch(/your booking has been updated/i);
      });

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );
      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const status = await screen.findByRole("status");
      expect(status.textContent).toMatch(/this reservation has been cancelled/i);
      expect(status.textContent).not.toMatch(/your booking has been updated/i);
    });

    // The client replays a DELETE whose answer was lost, and the server refuses the repeat.
    it.each([
      ["shows the booking cancelled", "CANCELLED", false],
      ["keeps the failure on screen", "PENDING", true],
    ])(
      "%s when the cancel is refused and the booking reads back %s",
      async (_name, status, open) => {
        mockSearchParams.set("token", "valid-token-abc");
        mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

        renderPage();
        await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

        fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");
        mockFetch.mockResolvedValueOnce(
          makeErrorResponse(409, { title: "Conflict", status: 409, detail: "Already cancelled" })
        );
        mockFetch.mockImplementation(async () =>
          makeOkResponse(makeManagedPayload({ reservation: { status } }))
        );
        fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));

        if (open) {
          await waitFor(() => expect(within(dialog).getByRole("alert")).toBeDefined());
        } else {
          await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
          expect((await screen.findByRole("status")).textContent).toMatch(
            /this reservation has been cancelled/i
          );
        }
        mockFetch.mockReset();
      }
    );
  });

  // A network error also pauses react-query reads, which must not hold the dialog open.
  it("shows the failure when the device is offline for the cancel", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

    renderPage();
    await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
    const dialog = await screen.findByRole("dialog");
    mockFetch.mockRejectedValue(new Error("offline"));
    onlineManager.setOnline(false);
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));
      await waitFor(() => expect(within(dialog).getByRole("alert")).toBeDefined());
    } finally {
      onlineManager.setOnline(true);
      mockFetch.mockReset();
    }
  });

  describe("cancellation fee disclosure (guest cancel never showed a charged fee)", () => {
    const policy = {
      depositAmountCents: 5000,
      freeCancellationHours: 2,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    // 1h out, inside the 2h free window → a late fee, evaluated the same way the staff
    // dialog's quote is (evaluateCancellationQuote), with initiator fixed to "guest" (a
    // manage-token cancel is never a staff cancel, whoever is signed in elsewhere).
    const reservationStart = new Date(BEFORE_BOOKINGS.getTime() + 60 * 60 * 1000);
    const expectedQuote = evaluateCancellationQuote(
      policy,
      reservationStart,
      "usd",
      BEFORE_BOOKINGS,
      "guest"
    );

    it("shows the fee the guest will be charged before they confirm, and records it on the executed cancel", async () => {
      mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse({
          data: {
            ...makeManagedPayload({ reservation: { startTime: reservationStart.toISOString() } })
              .data,
            deposit: {
              id: "dep-1",
              amountCents: policy.depositAmountCents,
              currency: "usd",
              status: "held",
            },
          },
        })
      );

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByTestId("cancellation-fee-banner").textContent).toContain(
        expectedQuote!.label
      );

      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );
      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const cancelCall = mockFetch.mock.calls.find(
        (call) =>
          (call[1] as RequestInit | undefined)?.method === "DELETE" &&
          String(call[0]).includes("/public/v1/reservations/manage")
      );
      const body = JSON.parse((cancelCall![1] as RequestInit).body as string);
      expect(body.cancellationNote).toContain(expectedQuote!.label);
    });

    it.each([
      ["fully refunded", 5000, false],
      ["partly refunded", 2000, true],
    ])(
      "an applied deposit that is %s quotes a fee only if money is left (#15360)",
      async (_name, postCaptureRefundCents, quoted) => {
        mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
        mockSearchParams.set("token", "valid-token-applied-refund");
        const { data } = makeManagedPayload({
          reservation: { startTime: reservationStart.toISOString() },
        });
        mockFetch.mockResolvedValueOnce(
          makeOkResponse({
            data: {
              ...data,
              deposit: {
                amountCents: 5000,
                currency: "usd",
                status: "applied",
                postCaptureRefundCents,
              },
            },
          })
        );
        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");

        expect(within(dialog).queryByTestId("cancellation-fee-banner") !== null).toBe(quoted);
      }
    );

    // The late fee on this $50 deposit is $25, and the server counts what it gave back before.
    it.each([
      ["above what is left", 4000, "Late cancellation fee: $10.00 — refund $0.00"],
      ["below what is left", 1000, "Late cancellation fee: $25.00 — refund $15.00"],
    ])(
      "quotes only money still held after a partial refund, fee %s (#15371)",
      async (_name, postCaptureRefundCents, label) => {
        mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
        mockSearchParams.set("token", "valid-token-partial-refund");
        const { data } = makeManagedPayload({
          reservation: { startTime: reservationStart.toISOString() },
        });
        const deposit = {
          amountCents: 5000,
          currency: "usd",
          status: "applied",
          postCaptureRefundCents,
        };
        mockFetch.mockResolvedValue(makeOkResponse({ data: { ...data, deposit } }));
        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByTestId("cancellation-fee-banner")).toHaveTextContent(label);

        fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));
        const cancelCall = await waitFor(() => {
          const call = mockFetch.mock.calls.find(([, init]) => init?.method === "DELETE");
          expect(call).toBeDefined();
          return call!;
        });
        expect(JSON.parse(cancelCall[1].body).cancellationNote).toContain(label);
      }
    );

    it("still quotes an already-paid deposit when the venue later disabled deposits (policy null, cancellationTerms present)", async () => {
      mockUseVenuePolicy.mockReturnValue({
        policy: null,
        cancellationTerms: {
          freeCancellationHours: policy.freeCancellationHours,
          lateCancellationFeePercent: policy.lateCancellationFeePercent,
          noShowFeePercent: policy.noShowFeePercent,
        },
        currencyCode: "USD",
        isLoading: false,
      });
      mockSearchParams.set("token", "valid-token-legacy-paid");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse({
          data: {
            ...makeManagedPayload({
              reservation: { startTime: reservationStart.toISOString() },
            }).data,
            deposit: {
              id: "dep-1",
              amountCents: 5000,
              currency: "usd",
              status: "held",
            },
          },
        })
      );

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByTestId("cancellation-fee-banner").textContent).toContain(
        expectedQuote!.label
      );
    });

    it("quotes the refund still being retried, as the assistant does (#15387)", async () => {
      mockSearchParams.set("token", "valid-token-unsent-refund");
      const deposit = {
        amountCents: 5000,
        currency: "usd",
        status: "partial_refunded",
        refundAmountCents: 2000,
      };
      const { data } = makeManagedPayload({
        reservation: { startTime: reservationStart.toISOString() },
      });
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { ...data, deposit } }));
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByTestId("cancellation-fee-banner")).toHaveTextContent(
        "Late cancellation fee: $30.00 — refund $20.00"
      );
    });

    it("names the deposit already kept, which cancelling will not return (#15399)", async () => {
      mockSearchParams.set("token", "valid-token-kept-deposit");
      const deposit = { amountCents: 5000, currency: "usd", status: "forfeited" };
      const { data } = makeManagedPayload({
        reservation: { startTime: reservationStart.toISOString() },
      });
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { ...data, deposit } }));
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByTestId("cancellation-fee-banner")).toHaveTextContent(
        "The $50.00 deposit was already kept and won't be returned"
      );
    });

    it("says a refund still being retried is on its way, not returned (#15399)", async () => {
      mockSearchParams.set("token", "valid-token-unsent-wording");
      const deposit = {
        amountCents: 5000,
        currency: "usd",
        status: "partial_refunded",
        refundAmountCents: 2000,
      };
      const { data } = makeManagedPayload({
        reservation: { startTime: reservationStart.toISOString() },
      });
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { ...data, deposit } }));
      renderPage();
      await screen.findByText("Jane Doe");
      const card = screen.getByTestId("manage-deposit-status");
      expect(card).toHaveTextContent("$20.00 refund on its way");
      expect(card).not.toHaveTextContent(/returned/i);
    });

    // The server moves no money for a deposit it no longer holds (#15356).
    it.each(["pending", "refunded", "partial_refunded", "uncollectable"])(
      "quotes no fee when the deposit is %s (#15356)",
      async (status) => {
        mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
        mockSearchParams.set("token", "valid-token-abc");
        const deposit = { amountCents: policy.depositAmountCents, currency: "usd", status };
        const { data } = makeManagedPayload({
          reservation: { startTime: reservationStart.toISOString() },
        });
        mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { ...data, deposit } }));
        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");

        expect(within(dialog).queryByTestId("cancellation-fee-banner")).toBeNull();
      }
    );

    it.each([
      ["held", /no cancellation fee|refund/i],
      ["applied", null],
    ])(
      "quotes no fee once the party has sat down, with a deposit %s (#15086)",
      async (status, banner) => {
        mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
        mockSearchParams.set("token", "valid-token-abc");
        const deposit = { amountCents: policy.depositAmountCents, currency: "usd", status };
        const { data } = makeManagedPayload({
          reservation: { startTime: reservationStart.toISOString() },
        });
        mockFetch.mockResolvedValueOnce(
          makeOkResponse({ data: { ...data, partyCame: true, deposit } })
        );
        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");

        const shown = within(dialog).queryByTestId("cancellation-fee-banner");
        // Money already put towards the meal does not move, so nothing is promised.
        if (banner) expect(shown?.textContent).toMatch(banner);
        else expect(shown).toBeNull();
        expect(dialog.textContent).not.toContain(expectedQuote!.label);
      }
    );

    it("quotes no fee to a guest who paid no deposit (#14305)", async () => {
      mockUseVenuePolicy.mockReturnValue({ policy, currencyCode: "USD", isLoading: false });
      mockSearchParams.set("token", "valid-token-no-deposit");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse({
          data: {
            ...makeManagedPayload({ reservation: { startTime: reservationStart.toISOString() } })
              .data,
            deposit: null,
          },
        })
      );

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).queryByTestId("cancellation-fee-banner")).toBeNull();
    });

    it.each([
      ["warns a guest who paid a deposit", 2500, "held", true],
      ["says nothing to a guest who paid none", null, "held", false],
      ["says nothing to a guest whose deposit was released", 2500, "refunded", false],
    ])(
      "when the terms could not be read, %s (#14704)",
      async (_name, amountCents, status, warned) => {
        const refetchTerms = vi.fn();
        mockUseVenuePolicy.mockReturnValue({
          policy: null,
          currencyCode: null,
          isLoading: false,
          isUnknown: true,
          refetch: refetchTerms,
        });
        mockSearchParams.set("token", "valid-token-no-terms");
        const deposit = { id: "dep-1", amountCents, currency: "USD", status };
        mockFetch.mockResolvedValueOnce(
          makeOkResponse({
            data: {
              ...makeManagedPayload({}).data,
              deposit: amountCents === null ? null : deposit,
            },
          })
        );

        renderPage();
        await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
        fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
        const dialog = await screen.findByRole("dialog");
        const warning = within(dialog).queryByText(/may cost you part or all of your deposit/);
        expect(warning !== null).toBe(warned);
        expect(refetchTerms).toHaveBeenCalledTimes(1);
      }
    );

    it("prefers stored data.deposit.amountCents over venue config (including 0)", async () => {
      const perPersonPolicy = { ...policy, depositAmountCents: 2500 };
      mockUseVenuePolicy.mockReturnValue({
        policy: perPersonPolicy,
        depositType: "per_person",
        currencyCode: "USD",
        isLoading: false,
      });
      mockSearchParams.set("token", "valid-token-dep");
      const payload = makeManagedPayload({
        reservation: { startTime: reservationStart.toISOString(), partySize: 4 },
      });
      mockFetch.mockResolvedValueOnce(
        makeOkResponse({
          data: {
            ...payload.data,
            deposit: {
              id: "dep-1",
              amountCents: 12000,
              currency: "USD",
              status: "held",
              refundedAmountCents: 0,
              createdAt: new Date().toISOString(),
            },
          },
        })
      );

      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByTestId("cancellation-fee-banner").textContent).toContain("$60.00");
    });
  });

  describe("link-expired state (#4980)", () => {
    it("shows the message and an actionable link out (no dead end)", async () => {
      mockSearchParams.set("token", "expired-token");
      mockFetch.mockResolvedValueOnce(
        makeErrorResponse(410, { status: 410, detail: "Token expired" })
      );

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("This link has expired")).toBeDefined();
      });
      expect(screen.getByText(/contact the restaurant/i)).toBeDefined();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(/matt butler engineering/i)).toBeNull();
    });
  });

  describe("invalid-link state (#4980)", () => {
    it("shows the message and an actionable link out (no dead end)", async () => {
      mockSearchParams.set("token", "bad-token");
      mockFetch.mockResolvedValueOnce(
        makeErrorResponse(401, { status: 401, detail: "Invalid token" })
      );

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("This link can't be used")).toBeDefined();
        expect(
          screen.getByText(/latest confirmation email.*contact the restaurant/i)
        ).toBeDefined();
      });
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(/matt butler engineering/i)).toBeNull();
    });
  });
  describe("retryable load-error state", () => {
    it.each([408, 429])(
      "says the house is busy, not that the link is bad, on a %i",
      async (code) => {
        mockSearchParams.set("token", "valid-token-abc");
        mockFetch.mockImplementation(async () =>
          makeErrorResponse(code, { status: code, detail: "slow down" })
        );

        renderPage();

        await screen.findByRole(
          "heading",
          { name: "We're slammed right now." },
          { timeout: 15_000 }
        );
        expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
      },
      20_000
    );

    it("keeps the booking on screen when the reload after a change fails (#14653)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /change booking/i }));
      mockFetch.mockResolvedValueOnce(makeErrorResponse(500, { status: 500, detail: "x" }));
      fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));

      expect(await screen.findByText("Couldn't refresh your reservation")).toBeDefined();
      expect(screen.getByText("Jane Doe")).toBeDefined();
      // The change was saved, so the page shows the new booking, not the old one.
      expect(screen.getByText("5 guests")).toBeDefined();
      expect(screen.queryByText("Something went wrong")).toBeNull();

      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { partySize: 6 } }))
      );
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("6 guests")).toBeDefined();
      expect(screen.queryByText("Couldn't refresh your reservation")).toBeNull();
    });

    it("rereads the booking when the guest comes back to the page (#14976)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      mockFetch.mockResolvedValueOnce(
        makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
      );
      try {
        await act(async () => focusManager.setFocused(false));
        await act(async () => focusManager.setFocused(true));
        await waitFor(() =>
          expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull()
        );

        // Once the link has expired that is final: a later read that fails in passing must not
        // bring the old booking back.
        mockFetch.mockResolvedValueOnce(makeErrorResponse(410, { status: 410, detail: "x" }));
        await act(async () => focusManager.setFocused(false));
        await act(async () => focusManager.setFocused(true));
        await waitFor(() => expect(screen.queryByText("Jane Doe")).toBeNull());
        const reads = mockFetch.mock.calls.length;
        await act(async () => focusManager.setFocused(false));
        await act(async () => focusManager.setFocused(true));
        expect(mockFetch).toHaveBeenCalledTimes(reads);
      } finally {
        cleanup();
        focusManager.setFocused(undefined);
      }
    });

    it("shows a cancelled booking as cancelled when the reload fails (#14653)", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /cancel reservation/i }));
      const dialog = await screen.findByRole("dialog");
      mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
      mockFetch.mockResolvedValueOnce(makeErrorResponse(500, { status: 500, detail: "x" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));

      expect(await screen.findByText("Couldn't refresh your reservation")).toBeDefined();
      expect(screen.getAllByText(/this reservation has been cancelled/i).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: /cancel reservation/i })).toBeNull();
    });

    it("still says the link has expired when a reload finds that out", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: /change booking/i }));
      mockFetch.mockResolvedValueOnce(makeErrorResponse(410, { status: 410, detail: "x" }));
      fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));

      await waitFor(() => expect(screen.queryByText("Jane Doe")).toBeNull());
    });

    it("shows a retry action for a server error, not the invalid-link message", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeErrorResponse(500, { status: 500, detail: "Internal Server Error" })
      );

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Something went wrong")).toBeDefined();
      });
      expect(screen.queryByText("This link can't be used")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    });

    it("reloads the reservation when Retry is clicked after a server error", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeErrorResponse(500, { status: 500, detail: "Internal Server Error" })
      );

      renderPage();
      await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeDefined());

      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());
    });
  });

  describe("cancelled by the venue", () => {
    const venueCancellation = {
      refundStatus: "done",
      closureDate: "2026-06-19",
      closureMessage: "Closed for a private event",
      offers: [
        {
          id: "2026-06-20T02:00:00.000Z",
          date: "2026-06-19",
          startTime: "2026-06-20T02:00:00.000Z",
        },
      ],
      rebooked: null,
    };

    function payload(cancellation: unknown) {
      const base = makeManagedPayload({ reservation: { status: "CANCELLED" } });
      return { data: { ...base.data, venueCancellation: cancellation } };
    }

    it("shows the refund status and rebook offers instead of the generic cancelled line", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(payload(venueCancellation)));

      renderPage();

      await waitFor(() => expect(screen.getByText("Your reservation was cancelled")).toBeDefined());
      expect(screen.getByText(/deposit has been refunded/i)).toBeDefined();
      expect(screen.getAllByRole("button", { name: /^Rebook/ })).toHaveLength(1);
      expect(screen.queryByText("This reservation has been cancelled.")).toBeNull();
      expect(screen.queryByRole("link", { name: enUS.manageReservation.bookAgain })).toBeNull();
    });

    it("says which date the venue is closed and quotes its message", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(payload(venueCancellation)));

      renderPage();

      await waitFor(() => expect(screen.getByText(/is closed Fri, Jun 19/)).toBeDefined());
      expect(screen.getByText(/Closed for a private event/)).toBeDefined();
    });

    it("hides Add to Calendar for a cancelled reservation", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(payload(venueCancellation)));

      renderPage();

      await waitFor(() => expect(screen.getByText("Your reservation was cancelled")).toBeDefined());
      expect(screen.queryByRole("heading", { name: "Add to Calendar" })).toBeNull();
      expect(screen.queryByRole("button", { name: /\.ics/i })).toBeNull();
      expect(screen.queryByRole("link", { name: /google/i })).toBeNull();
    });

    it("with no offers shows only the picker link", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(
          payload({
            refundStatus: "none",
            closureDate: "2026-06-19",
            closureMessage: null,
            offers: [],
            rebooked: null,
          })
        )
      );

      renderPage();

      await waitFor(() => expect(screen.getByText("Your reservation was cancelled")).toBeDefined());
      expect(screen.queryByRole("button", { name: /^Rebook/ })).toBeNull();
      expect(screen.getByRole("link", { name: /other dates and times/i })).toBeDefined();
    });

    it("shows a rebooked state linking to the new reservation, with no offers", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(
        makeOkResponse(
          payload({
            refundStatus: "none",
            closureDate: "2026-06-19",
            closureMessage: null,
            offers: [],
            rebooked: { startTime: "2026-06-20T02:00:00.000Z", manageToken: "new-tok" },
          })
        )
      );

      renderPage();

      await waitFor(() => expect(screen.getByText(/you.re rebooked for/i)).toBeDefined());
      expect(screen.queryByRole("button", { name: /^Rebook/ })).toBeNull();
      const link = screen.getByRole("link", { name: /view your new reservation/i });
      expect(link.getAttribute("href")).toContain("token=new-tok");
    });

    it("a booking cancelled by the guest keeps the plain cancelled line", async () => {
      mockSearchParams.set("token", "valid-token-abc");
      mockFetch.mockResolvedValueOnce(makeOkResponse(payload(null)));

      renderPage();

      await waitFor(() =>
        expect(screen.getByText("This reservation has been cancelled.")).toBeDefined()
      );
      expect(screen.queryByText("Your reservation was cancelled")).toBeNull();
    });
  });

  describe("landmarks (axe landmark-one-main / page-has-heading-one)", () => {
    function landmarks() {
      return {
        mains: screen.getAllByRole("main"),
        h1s: screen.getAllByRole("heading", { level: 1 }),
      };
    }

    it("no-token state has one main and an h1", async () => {
      renderPage();
      const { mains, h1s } = landmarks();
      expect(mains).toHaveLength(1);
      expect(h1s).toHaveLength(1);
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("loading state has one main and an h1", async () => {
      mockSearchParams.set("token", "slow-token");
      mockFetch.mockReturnValueOnce(new Promise<Response>(vi.fn()));
      renderPage();
      const { mains, h1s } = landmarks();
      expect(mains).toHaveLength(1);
      expect(h1s).toHaveLength(1);
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("error state has one main and an h1", async () => {
      mockSearchParams.set("token", "bad-token");
      mockFetch.mockResolvedValueOnce(
        makeErrorResponse(401, { status: 401, detail: "Invalid token" })
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("This link can't be used")).toBeDefined());
      const { mains, h1s } = landmarks();
      expect(mains).toHaveLength(1);
      expect(h1s).toHaveLength(1);
      expect(within(screen.getByRole("main")).getByText("This link can't be used")).toBeDefined();
    });

    it("resolved state has one main and an h1", async () => {
      mockSearchParams.set("token", "valid-token");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
      const { mains, h1s } = landmarks();
      expect(mains).toHaveLength(1);
      expect(h1s).toHaveLength(1);
      expect(within(screen.getByRole("main")).getByText("Jane Doe")).toBeDefined();
      expect(within(screen.getByRole("main")).getByRole("heading", { level: 1 })).toBeDefined();
    });

    it("resolved state without a venue still has an h1", async () => {
      mockSearchParams.set("token", "valid-token");
      mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload({ venue: null })));
      renderPage();
      await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
      const { mains, h1s } = landmarks();
      expect(mains).toHaveLength(1);
      expect(h1s).toHaveLength(1);
    });
  });
});

describe("ManageReservationPage Special Requests card", () => {
  const label = enUS.bookingWidget.specialRequests.label;

  async function renderWithNotes(notes: string | null, status = "PENDING") {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(makeManagedPayload({ reservation: { notes, status } as never }))
    );
    const view = renderPage();
    await waitFor(() => expect(screen.getByText("Jane Doe")).toBeDefined());
    return view;
  }

  /** Every Card here is `<Card><Stack><Text as="h2">`, so a card is its heading's grandparent. */
  function cardOf(heading: HTMLElement): HTMLElement {
    const card = heading.parentElement?.parentElement;
    if (!card) throw new Error("heading is not inside a Card");
    return card;
  }

  function cardCount(container: HTMLElement): number {
    const cardClass = cardOf(screen.getByRole("heading", { name: "Reservation Details" }))
      .classList[0];
    if (!cardClass) throw new Error("Card has no class");
    return container.getElementsByClassName(cardClass).length;
  }

  function wordsOf(group: HTMLElement): HTMLElement {
    const words = group.querySelector<HTMLElement>('[dir="auto"]');
    if (!words) throw new Error("no words element in the Special Requests group");
    return words;
  }

  it("names the group by its h2 and says the acknowledgement", async () => {
    await renderWithNotes(TWO_LINE_NOTE);
    const group = screen.getByRole("group", { name: label });
    expect(within(group).getByRole("heading", { level: 2, name: label })).toBeDefined();
    expect(
      within(group).getByText(enUS.bookingWidget.specialRequests.acknowledgement)
    ).toBeDefined();
  });

  it("renders the guest's words as one text node, line break kept, dir=auto", async () => {
    await renderWithNotes(TWO_LINE_NOTE);
    const words = wordsOf(screen.getByRole("group", { name: label }));
    expect(words.childNodes).toHaveLength(1);
    expect(words.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(words.firstChild?.nodeValue).toBe(TWO_LINE_DISPLAYED);
    expect(words.classList.contains("requestsText")).toBe(true);
  });

  it("moves the request out of the details card, so the group appears once", async () => {
    await renderWithNotes(TWO_LINE_NOTE);
    const details = cardOf(screen.getByRole("heading", { name: "Reservation Details" }));
    expect(within(details).queryByText(label)).toBeNull();
    expect(screen.getAllByRole("group", { name: label })).toHaveLength(1);
  });

  it("sits after the details card and before Add to Calendar", async () => {
    await renderWithNotes(TWO_LINE_NOTE);
    const group = screen.getByRole("group", { name: label });
    const details = cardOf(screen.getByRole("heading", { name: "Reservation Details" }));
    const calendar = screen.getByRole("heading", { name: "Add to Calendar" });
    expect(details.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group.compareDocumentPosition(calendar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("still shows the group on a CANCELLED reservation", async () => {
    await renderWithNotes(TWO_LINE_NOTE, "CANCELLED");
    expect(screen.getByText("This reservation has been cancelled.")).toBeDefined();
    expect(screen.getByRole("group", { name: label })).toBeDefined();
  });

  it.each(EMPTY_NOTES)("renders no block, label, line or card for %j", async (notes) => {
    const withNotes = await renderWithNotes(TWO_LINE_NOTE);
    const present = cardCount(withNotes.container);
    withNotes.unmount();
    const { container } = await renderWithNotes(notes);
    expect(screen.queryByRole("group", { name: label })).toBeNull();
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.queryByText(enUS.bookingWidget.specialRequests.acknowledgement)).toBeNull();
    expect(cardCount(container)).toBe(present - 1);
  });

  it("keeps untrusted text as literal characters", async () => {
    await renderWithNotes(UNTRUSTED_NOTE);
    const group = screen.getByRole("group", { name: label });
    const words = wordsOf(group);
    expect(words.childNodes).toHaveLength(1);
    expect(words.firstChild?.nodeValue).toBe(UNTRUSTED_NOTE);
    expect(group.querySelector("script, a")).toBeNull();
  });

  it("is never inside or around a live region", async () => {
    await renderWithNotes(TWO_LINE_NOTE);
    const group = screen.getByRole("group", { name: label });
    expect(group.closest("[aria-live]")).toBeNull();
    expect(group.querySelector("[aria-live]")).toBeNull();
  });

  it("wraps the words and insets the card with tokens (CSS text)", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/pages/ManageReservationPage.module.css"),
      "utf-8"
    );
    const rule = (name: string) => css.match(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    expect(rule("requestsText")).toMatch(/white-space:\s*pre-wrap;/);
    expect(rule("requestsText")).toMatch(/overflow-wrap:\s*anywhere;/);
    expect(rule("cardInset")).toMatch(/padding:\s*var\(--rialto-space-lg\);/);
  });
});

describe("ManageReservationPage change booking", () => {
  const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  function mockPayload(
    reservation: Partial<typeof validReservation> = {},
    venue: Partial<typeof validVenue> & { modificationCutoffHours?: number | null } = {}
  ) {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(
        makeManagedPayload({
          reservation: { startTime: hoursFromNow(72), endTime: hoursFromNow(74), ...reservation },
          venue,
        })
      )
    );
  }

  it.each(["PENDING", "CONFIRMED"])("offers Change booking for %s", async (status) => {
    mockPayload({ status });
    renderPage();
    expect(await screen.findByRole("button", { name: /change booking/i })).toBeDefined();
  });

  it.each(["CANCELLED", "COMPLETED"])("does not offer Change booking for %s", async (status) => {
    mockPayload({ status });
    renderPage();
    await screen.findByText("The Oak Table");
    expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull();
  });

  it("does not offer Change booking when venue is null", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload({ venue: null })));
    renderPage();
    await screen.findByRole("button", { name: /cancel reservation/i });
    expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull();
  });

  it("inside the cutoff, hides the button and shows a caption with the call link", async () => {
    mockPayload(
      { startTime: hoursFromNow(2), endTime: hoursFromNow(4) },
      { modificationCutoffHours: 24 }
    );
    renderPage();
    await screen.findByText("The Oak Table");
    expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull();
    expect(screen.getByText(/changes close 24 hours before your visit/i)).toBeDefined();
    expect(screen.getAllByRole("link", { name: /call the oak table/i }).length).toBeGreaterThan(0);
  });

  it("offers a new booking, not a change or cancel, once the booking is over (#14648)", async () => {
    mockPayload({ status: "CONFIRMED", startTime: hoursFromNow(-20), endTime: hoursFromNow(-18) });
    renderPage();
    expect(await screen.findByText(enUS.manageReservation.over)).toBeDefined();
    expect(screen.getByRole("link", { name: enUS.manageReservation.bookAgain })).toHaveAttribute(
      "href",
      expect.stringContaining("book/the-oak-table")
    );
    expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull();
    expect(screen.queryByRole("button", { name: enUS.manageReservation.cancel })).toBeNull();
  });

  it("offers a new booking on a cancelled one (#15328)", async () => {
    mockPayload({ status: "CANCELLED" });
    renderPage();
    expect(
      await screen.findByRole("link", { name: enUS.manageReservation.bookAgain })
    ).toHaveAttribute("href", expect.stringContaining("book/the-oak-table"));
    expect(screen.queryByText(enUS.manageReservation.over)).toBeNull();
  });

  it("keeps change and cancel while a late guest's table is still booked", async () => {
    mockPayload({ status: "CONFIRMED", startTime: hoursFromNow(-0.5), endTime: hoursFromNow(1.5) });
    renderPage();
    expect(await screen.findByRole("button", { name: /change booking/i })).toBeDefined();
    expect(screen.getByRole("button", { name: enUS.manageReservation.cancel })).toBeDefined();
    expect(screen.queryByText(enUS.manageReservation.over)).toBeNull();
  });

  it("tracks the live clock: the button hides once the cutoff passes while the page stays open", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-06-01T00:00:00.000Z"));
    mockPayload(
      { startTime: hoursFromNow(25), endTime: hoursFromNow(27) },
      { modificationCutoffHours: 24 }
    );
    renderPage();
    expect(await screen.findByRole("button", { name: /change booking/i })).toBeDefined();

    await act(async () => {
      vi.advanceTimersByTime(2 * 3_600_000);
    });

    expect(screen.queryByRole("button", { name: /change booking/i })).toBeNull();
    vi.useRealTimers();
  });

  it("after a change: closes the dialog, refetches, announces, and uses the new time for the ICS", async () => {
    mockPayload();
    const newStart = hoursFromNow(96);
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(
        makeManagedPayload({ reservation: { startTime: newStart, endTime: hoursFromNow(98) } })
      )
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /change booking/i }));
    fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/your booking has been updated/i);
    expect(screen.queryByRole("button", { name: "mock-change-done" })).toBeNull();

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Apple or other calendar" }));
      expect(mockBuildIcs).toHaveBeenLastCalledWith(
        expect.objectContaining({ startTime: newStart }),
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
    });
  });
});

describe("ManageReservationPage focus return (#8234, WCAG 2.4.3)", () => {
  const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  function mockPayload() {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(
        makeManagedPayload({
          reservation: { startTime: hoursFromNow(72), endTime: hoursFromNow(74) },
        })
      )
    );
  }

  it("dismissing the change dialog returns focus to Change booking", async () => {
    mockPayload();
    renderPage();
    const trigger = await screen.findByRole("button", { name: /change booking/i });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "mock-change-dismiss" }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("a successful change returns focus to Change booking", async () => {
    mockPayload();
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(
        makeManagedPayload({
          reservation: { startTime: hoursFromNow(96), endTime: hoursFromNow(98) },
        })
      )
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /change booking/i }));
    fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));
    await screen.findByRole("status");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /change booking/i })).toHaveFocus()
    );
  });

  it("dismissing the cancel dialog returns focus to Cancel", async () => {
    mockPayload();
    renderPage();
    const trigger = await screen.findByRole("button", { name: /cancel reservation/i });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /keep reservation/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("a confirmed cancel moves focus to the page heading (the Cancel control is gone)", async () => {
    mockPayload();
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /cancel reservation/i }));
    const dialog = await screen.findByRole("dialog");
    mockFetch.mockResolvedValueOnce(makeOkResponse({ data: { status: "CANCELLED" } }));
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(makeManagedPayload({ reservation: { status: "CANCELLED" } }))
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /^cancel reservation$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
});

describe("ManageReservationPage night-of layout", () => {
  const MIN = 60_000;
  const LA = "America/Los_Angeles";
  const AUCKLAND = "Pacific/Auckland";

  /** A confirmed 19:00-21:00 (venue wall clock) booking on `date`, as the manage endpoint serves it. */
  function nightPayload(options: {
    date: string;
    startTime: string;
    timezone: string;
    status?: string;
    venueExtras?: Record<string, unknown>;
    guestSignals?: { late: number; arrived: number };
  }) {
    const end = new Date(Date.parse(options.startTime) + 120 * MIN).toISOString();
    return {
      data: {
        reservation: {
          ...validReservation,
          date: options.date,
          startTime: options.startTime,
          endTime: end,
          status: options.status ?? "CONFIRMED",
        },
        venue: { ...validVenue, ianaTimezone: options.timezone, ...options.venueExtras },
        ...(options.guestSignals ? { guestSignals: options.guestSignals } : {}),
      },
    };
  }

  const NIGHT = {
    date: "2026-06-14",
    startTime: "2026-06-15T02:00:00.000Z", // 19:00 PDT on 06-14
    timezone: LA,
  };

  function setNow(iso: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
  }

  beforeEach(() => {
    mockSearchParams.set("token", "valid-token-abc");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function renderLoaded(payload: unknown) {
    mockFetch.mockResolvedValueOnce(makeOkResponse(payload));
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "The Oak Table" });
  }

  it("shows the night-of layout on the reservation date, replacing the details card", async () => {
    setNow("2026-06-15T01:00:00.000Z"); // 18:00 PDT, T-1h
    await renderLoaded(nightPayload(NIGHT));
    expect(screen.getByRole("heading", { name: "Tonight at The Oak Table" })).toBeDefined();
    expect(screen.getByText("Your reservation starts in 1 hr")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Reservation Details" })).toBeNull();
    expect(screen.getByRole("button", { name: "Running 15 min late" })).toBeDefined();
    expect(screen.getByRole("button", { name: "We're here" })).toBeDefined();
  });

  it("names the day the guest should arrive for a table after midnight (#14334)", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    // Friday's service; 12:30 AM on Saturday in Los Angeles.
    await renderLoaded(
      nightPayload({ date: "2026-06-19", startTime: "2026-06-20T07:30:00.000Z", timezone: LA })
    );
    expect(screen.getByText(/Saturday, June 20/)).toBeDefined();
    expect(screen.queryByText(/Friday, June 19/)).toBeNull();
  });

  it("returns focus to Change booking when the change moves the booking onto tonight", async () => {
    setNow("2026-06-15T01:00:00.000Z"); // 18:00 PDT on 06-14
    await renderLoaded(
      nightPayload({ date: "2026-06-20", startTime: "2026-06-21T02:00:00.000Z", timezone: LA })
    );
    mockFetch.mockResolvedValueOnce(makeOkResponse(nightPayload(NIGHT)));
    fireEvent.click(screen.getByRole("button", { name: "Change booking" }));
    fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));
    await screen.findByRole("heading", { name: "Tonight at The Oak Table" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Change booking" })).toHaveFocus()
    );
  });

  it("leaves focus where the guest moved it while the changed booking reloads", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    await renderLoaded(
      nightPayload({ date: "2026-06-20", startTime: "2026-06-21T02:00:00.000Z", timezone: LA })
    );
    let release: (r: Response) => void = () => {};
    mockFetch.mockReturnValueOnce(new Promise<Response>((r) => (release = r)));
    fireEvent.click(screen.getByRole("button", { name: "Change booking" }));
    fireEvent.click(screen.getByRole("button", { name: "mock-change-done" }));
    const calendar = await screen.findByRole("button", { name: "Apple or other calendar" });
    act(() => calendar.focus());
    release(makeOkResponse(nightPayload(NIGHT)));
    await screen.findByRole("heading", { name: "Tonight at The Oak Table" });
    // useFocusAfter focuses on an animation frame; let two pass so a stray request would have landed.
    for (let frame = 0; frame < 2; frame++) {
      await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    }
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Change booking" }));
  });

  it("keeps the standard layout on any other day", async () => {
    setNow("2026-06-14T01:00:00.000Z"); // 18:00 PDT on 06-13
    await renderLoaded(nightPayload(NIGHT));
    expect(screen.getByRole("heading", { name: "Reservation Details" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "We're here" })).toBeNull();
  });

  it.each([["PENDING"], ["CANCELLED"], ["NO_SHOW"]])(
    "keeps the standard layout for a %s booking on the day",
    async (status) => {
      setNow("2026-06-15T01:00:00.000Z");
      await renderLoaded(nightPayload({ ...NIGHT, status }));
      expect(screen.queryByRole("button", { name: "We're here" })).toBeNull();
    }
  );

  describe("day boundary is the venue's midnight, not the runner's or UTC's", () => {
    it.each([
      // [label, venue tz, reservation date, now, night-of?]
      ["LA: 23:59:59 on the day", LA, "2026-06-14", "2026-06-15T06:59:59.000Z", true],
      ["LA: 00:00:00 the next day", LA, "2026-06-14", "2026-06-15T07:00:00.000Z", false],
      ["LA: 23:59:59 the day before", LA, "2026-06-14", "2026-06-14T06:59:59.000Z", false],
      ["LA: 00:00:00 on the day", LA, "2026-06-14", "2026-06-14T07:00:00.000Z", true],
      [
        "Auckland: 23:59:59 the day before",
        AUCKLAND,
        "2026-06-15",
        "2026-06-14T11:59:59.000Z",
        false,
      ],
      ["Auckland: 00:00:00 on the day", AUCKLAND, "2026-06-15", "2026-06-14T12:00:00.000Z", true],
      // Spring forward (LA 2026-03-08, a 23-hour day: PST until 02:00, PDT after).
      ["LA spring-forward: 23:59:59 before", LA, "2026-03-08", "2026-03-08T07:59:59.000Z", false],
      [
        "LA spring-forward: 00:00:00 starts the day",
        LA,
        "2026-03-08",
        "2026-03-08T08:00:00.000Z",
        true,
      ],
      [
        "LA spring-forward: 23:59:59 ends the day",
        LA,
        "2026-03-08",
        "2026-03-09T06:59:59.000Z",
        true,
      ],
      ["LA spring-forward: 00:00:00 after", LA, "2026-03-08", "2026-03-09T07:00:00.000Z", false],
      // Fall back (LA 2026-11-01, a 25-hour day: PDT until 02:00, PST after).
      ["LA fall-back: 23:59:59 before", LA, "2026-11-01", "2026-11-01T06:59:59.000Z", false],
      ["LA fall-back: 00:00:00 starts the day", LA, "2026-11-01", "2026-11-01T07:00:00.000Z", true],
      [
        "LA fall-back: 23:59:59 PST ends the day",
        LA,
        "2026-11-01",
        "2026-11-02T07:59:59.000Z",
        true,
      ],
      ["LA fall-back: 00:00:00 after", LA, "2026-11-01", "2026-11-02T08:00:00.000Z", false],
    ] as const)("%s", async (_label, timezone, date, now, nightOf) => {
      setNow(now);
      // The start time only has to be a plausible instant on `date`; the layout keys on the date.
      await renderLoaded(nightPayload({ date, timezone, startTime: `${date}T20:00:00.000Z` }));
      expect(screen.queryByRole("heading", { name: /^Tonight at/ }) !== null).toBe(nightOf);
      expect(screen.queryByRole("heading", { name: "Reservation Details" }) === null).toBe(nightOf);
    });
  });

  describe("after-midnight seating (ADR-029: service day 06-14, starts 00:30 on 06-15 PDT)", () => {
    const AFTER_MIDNIGHT = {
      date: "2026-06-14",
      startTime: "2026-06-15T07:30:00.000Z", // 00:30 PDT on 06-15
      timezone: LA,
    };
    const lateButton = () => screen.getByRole("button", { name: "Running 15 min late" });
    const hereButton = () => screen.getByRole("button", { name: "We're here" });

    it("18:00 on the service day (T-6.5h): layout shows, buttons wait for the 3-hour window", async () => {
      setNow("2026-06-15T01:00:00.000Z");
      await renderLoaded(nightPayload(AFTER_MIDNIGHT));
      expect(screen.getByRole("heading", { name: "Tonight at The Oak Table" })).toBeDefined();
      expect(lateButton()).toBeDisabled();
      expect(screen.getByText(/^Updates open 3 hours before/)).toBeDefined();
    });

    it.each([
      ["21:30 on the service day (T-3h)", "2026-06-15T04:30:00.000Z"],
      ["23:59:59 on the service day", "2026-06-15T06:59:59.000Z"],
      ["00:00 exactly (T-30m)", "2026-06-15T07:00:00.000Z"],
      ["00:15 (T-15m)", "2026-06-15T07:15:00.000Z"],
      ["00:30 (start)", "2026-06-15T07:30:00.000Z"],
      ["01:15 (T+45m)", "2026-06-15T08:15:00.000Z"],
    ])("%s: layout shows and buttons are enabled", async (_l, now) => {
      setNow(now);
      await renderLoaded(nightPayload(AFTER_MIDNIGHT));
      expect(screen.getByRole("heading", { name: "Tonight at The Oak Table" })).toBeDefined();
      expect(screen.queryByRole("heading", { name: "Reservation Details" })).toBeNull();
      expect(lateButton()).toBeEnabled();
      expect(hereButton()).toBeEnabled();
    });

    it("after T+45m the buttons close with the standard hint, still on the layout", async () => {
      setNow("2026-06-15T08:16:00.000Z"); // 01:16 PDT
      await renderLoaded(nightPayload(AFTER_MIDNIGHT));
      expect(lateButton()).toBeDisabled();
      expect(
        screen.getByText(
          "Updates open 3 hours before your reservation and close 45 minutes after it starts."
        )
      ).toBeDefined();
    });

    it("reverts to the standard layout once the calendar day has passed", async () => {
      setNow("2026-06-16T07:00:00.000Z"); // 00:00 PDT on 06-16
      await renderLoaded(nightPayload(AFTER_MIDNIGHT));
      expect(screen.getByRole("heading", { name: "Reservation Details" })).toBeDefined();
    });
  });

  describe("late booking (service day 06-14, starts 23:45 PDT, #14410)", () => {
    const LATE_NIGHT = { date: "2026-06-14", startTime: "2026-06-15T06:45:00.000Z", timezone: LA };

    it("keeps the night-of layout and its buttons past midnight, until T+45m", async () => {
      setNow("2026-06-15T07:05:00.000Z"); // 00:05 PDT on 06-15
      await renderLoaded(nightPayload(LATE_NIGHT));
      expect(screen.getByRole("heading", { name: "Tonight at The Oak Table" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Running 15 min late" })).toBeEnabled();
    });

    it("reverts to the standard layout once signals close", async () => {
      setNow("2026-06-15T07:31:00.000Z"); // T+46m
      await renderLoaded(nightPayload(LATE_NIGHT));
      expect(screen.getByRole("heading", { name: "Reservation Details" })).toBeDefined();
    });
  });

  it("switches layout while the page stays open, when the venue's clock passes midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-06-15T06:59:50.000Z")); // 23:59:50 PDT on the day
    await renderLoaded(nightPayload(NIGHT));
    expect(screen.queryByRole("heading", { name: /^Tonight at/ })).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.queryByRole("heading", { name: /^Tonight at/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Reservation Details" })).toBeDefined();
  });

  it("keeps focus on Change booking when the venue's clock passes midnight mid-page (#14099)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-06-15T06:59:50.000Z")); // 23:59:50 PDT on the day
    // A 23:00 table: still booked after midnight, with the signal window closed.
    await renderLoaded(nightPayload({ ...NIGHT, startTime: "2026-06-15T06:00:00.000Z" }));
    const changeButton = screen.getByRole("button", { name: "Change booking" });
    act(() => changeButton.focus());
    expect(changeButton).toHaveFocus();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByRole("heading", { name: "Reservation Details" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Change booking" })).toHaveFocus();
  });

  it("shows tonight's note and a directions link built from the venue address", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    await renderLoaded(
      nightPayload({
        ...NIGHT,
        venueExtras: {
          tonightNote: "Patio's open, dress warm",
          address: {
            line1: "1 Oak St",
            city: "Portland",
            region: "OR",
            postalCode: "97201",
            country: "US",
          },
        },
      })
    );
    expect(screen.getByText("Patio's open, dress warm")).toBeDefined();
    const link = screen.getByRole("link", { name: /Get directions/ });
    expect(new URL(link.getAttribute("href")!).searchParams.get("query")).toBe(
      "The Oak Table, 1 Oak St, Portland, OR 97201, US"
    );
  });

  it("posts the signal with the manage token and confirms it", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    await renderLoaded(nightPayload(NIGHT));
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({ data: { kind: "running-late", minutes: 15 } })
    );
    fireEvent.click(screen.getByRole("button", { name: "Running 15 min late" }));
    await waitFor(() =>
      expect(screen.getByText(/knows you're running about 15 minutes late/)).toBeDefined()
    );
    const [url, init] = mockFetch.mock.calls[1]! as [string, RequestInit];
    expect(new URL(url, "http://localhost").pathname).toBe("/public/v1/reservations/manage/signal");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer valid-token-abc");
    expect(JSON.parse(init.body as string)).toEqual({ kind: "running-late", minutes: 15 });
  });

  it("shows the server's refusal when it disagrees with the client window", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    await renderLoaded(nightPayload(NIGHT));
    mockFetch.mockResolvedValueOnce(
      makeErrorResponse(409, {
        type: "about:blank",
        title: "Cannot Signal",
        status: 409,
        detail: "Signals are only accepted around the reservation time",
      })
    );
    mockFetch.mockResolvedValueOnce(makeOkResponse(nightPayload(NIGHT)));
    fireEvent.click(screen.getByRole("button", { name: "We're here" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /isn't taking updates right now/
    );
    // The page itself did not fall into its dead-end error state.
    expect(screen.getByRole("heading", { name: "Tonight at The Oak Table" })).toBeDefined();
  });

  it("disables each button by the server's signal counts and the T-3h..T+45m window", async () => {
    setNow("2026-06-15T01:00:00.000Z");
    await renderLoaded(nightPayload({ ...NIGHT, guestSignals: { late: 3, arrived: 0 } }));
    expect(screen.getByRole("button", { name: "Running 15 min late" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "We're here" })).toBeEnabled();
  });

  it("disables both buttons before the window opens", async () => {
    setNow(new Date(Date.parse(NIGHT.startTime) - 3 * 60 * MIN - 1).toISOString());
    await renderLoaded(nightPayload(NIGHT));
    expect(screen.getByRole("button", { name: "We're here" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Running 15 min late" })).toBeDisabled();
    expect(screen.getByText(/open 3 hours before/)).toBeDefined();
  });
});

describe("ManageReservationPage brand match & deposit status (#12872)", () => {
  it("wraps the page in VenueThemeScope when the venue has a theme", async () => {
    mockUseVenuePolicy.mockReturnValue({
      policy: null,
      currencyCode: "USD",
      theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
      isLoading: false,
    });
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

    renderPage();
    await screen.findByText("Jane Doe");
    await waitFor(() => {
      const main = screen.getByRole("main");
      expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
        "#7a1f3d"
      );
    });
  });

  it("displays deposit amount and hold status clearly before opening Cancel", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload();
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          deposit: {
            status: "held",
            amountCents: 5000,
            currency: "usd",
            refundAmountCents: null,
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    const card = screen.getByTestId("manage-deposit-status");
    expect(card).toHaveTextContent("$50.00");
    expect(card).toHaveTextContent(/held/i);
  });

  it("shows a released deposit in its currency, never as a refund (#14411)", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload({ reservation: { status: "CANCELLED" } });
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          deposit: {
            status: "refunded",
            amountCents: 7500,
            currency: "cad",
            refundAmountCents: null,
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    const card = screen.getByTestId("manage-deposit-status");
    expect(card).toHaveTextContent(/CA\$75\.00/);
    expect(card).toHaveTextContent(/released/i);
    expect(card).not.toHaveTextContent(/refunded/i);
  });

  it("names the table upgrade fee kept after the guest dined (#14805)", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload({ reservation: { status: "COMPLETED" } });
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          deposit: {
            status: "partial_refunded",
            amountCents: 10000,
            currency: "usd",
            refundAmountCents: 7500,
            upgradeFeeChargedCents: 2500,
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    const card = screen.getByTestId("manage-deposit-status");
    expect(card).toHaveTextContent("Only the $25.00 table upgrade fee was charged");
    expect(card).not.toHaveTextContent(/refunded/i);
  });

  it("shows partial refund amount when deposit is partially refunded", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload({ reservation: { status: "CANCELLED" } });
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          deposit: {
            status: "partial_refunded",
            amountCents: 5000,
            currency: "usd",
            refundAmountCents: 2500,
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    const card = screen.getByTestId("manage-deposit-status");
    expect(card).toHaveTextContent("$50.00");
    expect(card).toHaveTextContent("$25.00");
  });

  it("omits the deposit section when no deposit is attached", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(makeOkResponse(makeManagedPayload()));

    renderPage();
    await screen.findByText("Jane Doe");
    expect(screen.queryByTestId("manage-deposit-status")).toBeNull();
  });

  it("hides the moved-time notice when a moved reservation is cancelled (#13124)", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload({ reservation: { status: "CANCELLED" } });
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          timeUpgrade: {
            status: "moved",
            originalStartTime: "2026-07-10T23:30:00.000Z",
            originalEndTime: "2026-07-11T01:00:00.000Z",
            targetStartTime: "2026-07-10T22:00:00.000Z",
            targetEndTime: "2026-07-10T23:30:00.000Z",
            targetLocalTime: "18:00",
            ianaTimezone: "America/New_York",
            changedAt: "2026-07-10T19:00:00.000Z",
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    expect(screen.queryByTestId("manage-time-upgrade-notice")).toBeNull();
  });

  it("hides the moved-time notice when reservation was moved back to originalStartTime (#13124)", async () => {
    mockSearchParams.set("token", "valid-token-abc");
    const base = makeManagedPayload();
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({
        data: {
          ...base.data,
          timeUpgrade: {
            status: "moved",
            originalStartTime: base.data.reservation.startTime,
            originalEndTime: base.data.reservation.endTime,
            targetStartTime: "2026-07-10T22:00:00.000Z",
            targetEndTime: "2026-07-10T23:30:00.000Z",
            targetLocalTime: "18:00",
            ianaTimezone: "America/New_York",
            changedAt: "2026-07-10T19:00:00.000Z",
          },
        },
      })
    );

    renderPage();
    await screen.findByText("Jane Doe");
    expect(screen.queryByTestId("manage-time-upgrade-notice")).toBeNull();
  });
});

describe("ManageReservationPage venue address (#15159)", () => {
  const address = {
    line1: "1 Market St",
    city: "Portland",
    region: "OR",
    postalCode: "97201",
    country: "US",
  };

  async function renderWithAddress(status: string, savedAddress?: typeof address) {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(
        makeManagedPayload({
          reservation: { status } as never,
          venue: { address: savedAddress } as never,
        })
      )
    );
    renderPage();
    await screen.findByTestId("manage-ticket");
  }

  it("says where the venue is before the day itself", async () => {
    await renderWithAddress("CONFIRMED", address);

    const ticket = within(screen.getByTestId("manage-ticket"));
    expect(ticket.getByText("1 Market St, Portland, OR 97201")).toBeInTheDocument();
    expect(ticket.getByRole("link", { name: /Get directions to/ })).toBeInTheDocument();
  });

  it("offers no directions when the venue has saved no address", async () => {
    await renderWithAddress("CONFIRMED");

    expect(screen.queryByRole("link", { name: /Get directions to/ })).not.toBeInTheDocument();
  });

  it("sends nobody to a cancelled booking", async () => {
    await renderWithAddress("CANCELLED", address);

    expect(screen.queryByRole("link", { name: /Get directions to/ })).not.toBeInTheDocument();
  });
});

describe("ManageReservationPage ticket (mbe-ui-studio)", () => {
  async function renderWith(status: string) {
    mockSearchParams.set("token", "valid-token-abc");
    mockFetch.mockResolvedValueOnce(
      makeOkResponse(makeManagedPayload({ reservation: { status } as never }))
    );
    renderPage();
    await screen.findByText("Jane Doe");
    return screen.getByRole("region", { name: "Reservation Details" });
  }

  it.each([
    ["PENDING", enUS.manageReservation.status.PENDING],
    ["CONFIRMED", enUS.manageReservation.status.CONFIRMED],
    ["CANCELLED", enUS.manageReservation.status.CANCELLED],
  ])("says the %s status on the ticket", async (status, label) => {
    const ticket = await renderWith(status);
    expect(within(ticket).getByText(label)).toBeDefined();
  });

  it("puts the date and time first, as the ticket's headline", async () => {
    const ticket = await renderWith("CONFIRMED");
    const date = within(ticket).getByTestId("manage-ticket-date");
    expect(date.textContent).toBe(formatLongDateWithYear(validReservation.date));
  });

  it("keeps Change booking and Cancel on the ticket, before the extras", async () => {
    const ticket = await renderWith("CONFIRMED");
    within(ticket).getByRole("button", { name: "Change booking" });
    within(ticket).getByRole("button", { name: "Cancel Reservation" });
    const invite = screen.getByTestId("party-invite");
    expect(ticket.compareDocumentPosition(invite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts Add to Calendar before the invite, group and assistant extras", async () => {
    await renderWith("CONFIRMED");
    const calendar = screen.getByRole("heading", { name: "Add to Calendar" });
    for (const id of ["party-invite", "group-recognition", "guest-assistant"]) {
      expect(
        calendar.compareDocumentPosition(screen.getByTestId(id)) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  });
});
