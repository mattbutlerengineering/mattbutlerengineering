import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
// The sheet is loaded on demand; loading it here keeps that wait out of the timed assertions.
import "./GuestConciergeSheet.js";
import { GuestConciergeTrigger, readBookingPrefill } from "./GuestConciergeTrigger.js";

describe("readBookingPrefill (#12949)", () => {
  it("returns null when date is missing or malformed", () => {
    expect(readBookingPrefill(new URLSearchParams())).toBeNull();
    expect(readBookingPrefill(new URLSearchParams("date=2026-12"))).toBeNull();
    expect(readBookingPrefill(new URLSearchParams("date=not-a-date"))).toBeNull();
  });

  it("omits sectionId when absent so an already-selected section is preserved", () => {
    const prefill = readBookingPrefill(
      new URLSearchParams("date=2026-12-25&partySize=4&timeSlot=2026-12-25T19:00:00")
    );
    expect(prefill).toEqual({
      key: "2026-12-25:4",
      date: "2026-12-25",
      partySize: 4,
      timeSlot: "2026-12-25T19:00:00",
    });
    expect("sectionId" in prefill!).toBe(false);
    expect(prefill?.sectionId).toBeUndefined();
  });

  it("includes sectionId when present and falls back to partySize 2 for invalid values", () => {
    expect(
      readBookingPrefill(new URLSearchParams("date=2026-12-25&partySize=0&sectionId=sec-patio"))
    ).toEqual({
      key: "2026-12-25:2",
      date: "2026-12-25",
      partySize: 2,
      timeSlot: undefined,
      sectionId: "sec-patio",
    });

    expect(
      readBookingPrefill(new URLSearchParams("date=2026-12-25&partySize=abc&sectionId=sec-bar"))
    ).toMatchObject({
      partySize: 2,
      sectionId: "sec-bar",
    });
  });

  it("supports ?time= alias for prefilled slot handoff (#13702)", () => {
    const prefill = readBookingPrefill(
      new URLSearchParams(
        "date=2026-12-25&partySize=4&time=2026-12-25T23%3A00%3A00Z&source=group_overflow"
      )
    );
    expect(prefill).toEqual({
      key: "2026-12-25:4",
      date: "2026-12-25",
      partySize: 4,
      timeSlot: "2026-12-25T23:00:00Z",
    });
  });

  it("rejects impossible calendar dates, clamps partySize to 1..20, and forwards tableId", () => {
    expect(readBookingPrefill(new URLSearchParams("date=2026-02-31&partySize=2"))).toBeNull();
    expect(readBookingPrefill(new URLSearchParams("date=2026-13-01&partySize=2"))).toBeNull();
    expect(
      readBookingPrefill(new URLSearchParams("date=2026-12-25&partySize=99&tableId=tbl-7"))
    ).toMatchObject({
      date: "2026-12-25",
      partySize: 20,
      tableId: "tbl-7",
    });
  });
});

describe("GuestConciergeTrigger (#12949)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders nothing when disabled", () => {
    const { container } = render(
      <GuestConciergeTrigger
        enabled={false}
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("lazy-opens the sheet, calls onSelectSlotChip, and closes on chip selection", async () => {
    const user = userEvent.setup();
    const onSelectSlotChip = vi.fn();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          reply: "We have 7:00 PM open.",
          slotChips: [
            {
              date: "2026-12-25",
              timeSlot: "2026-12-25T19:00:00",
              partySize: 2,
              label: "7:00 PM",
            },
          ],
          citations: [],
          allergenDisclaimer: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <GuestConciergeTrigger
        enabled
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        onSelectSlotChip={onSelectSlotChip}
        defaultDate="2026-12-25"
        defaultPartySize={2}
      />
    );

    await user.click(screen.getByRole("button", { name: "Ask the venue" }));
    const input = await screen.findByPlaceholderText("Ask about tables or menu…");
    expect(input).toHaveAttribute("maxlength", "500");

    await user.type(input, "Any openings?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    const chip = await screen.findByRole("button", { name: "7:00 PM · 2 guests" });
    await user.click(chip);

    expect(onSelectSlotChip).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-12-25",
        timeSlot: "2026-12-25T19:00:00",
        partySize: 2,
      })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("closes the sheet when dismissed", async () => {
    const user = userEvent.setup();
    render(
      <GuestConciergeTrigger enabled venueSlug="the-oak" venueName="The Oak Table" apiBaseUrl="" />
    );

    await user.click(screen.getByRole("button", { name: "Ask the venue" }));
    await screen.findByRole("dialog");

    await user.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("preserves conversation history when closed and reopened", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          reply: "Yes, we have outdoor heaters.",
          slotChips: [],
          citations: [],
          allergenDisclaimer: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <GuestConciergeTrigger
        enabled
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
      />
    );

    await user.click(screen.getByRole("button", { name: "Ask the venue" }));
    const input = await screen.findByPlaceholderText("Ask about tables or menu…");
    await user.type(input, "Heated patio?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByText("Yes, we have outdoor heaters.");

    await user.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Ask the venue" }));
    expect(await screen.findByText("Yes, we have outdoor heaters.")).toBeInTheDocument();
  });
});
