import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestConciergeSheet } from "./GuestConciergeSheet.js";

describe("GuestConciergeSheet (#12949)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts questions, renders citations + allergen disclaimer, and invokes onSelectSlotChip", async () => {
    const user = userEvent.setup();
    const onSelectSlotChip = vi.fn();
    const onClose = vi.fn();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          reply: "We have patio seating at 7:00 PM and Gluten-Free Rigatoni.",
          slotChips: [
            {
              date: "2026-12-25",
              timeSlot: "2026-12-25T19:00:00",
              partySize: 4,
              sectionId: "sec-patio",
              sectionName: "Patio",
              label: "7:00 PM · Patio · 4",
            },
          ],
          citations: [{ kind: "menu", title: "Dinner" }],
          allergenDisclaimer:
            "Please confirm any severe allergies or dietary requirements with your server.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={onClose}
        onSelectSlotChip={onSelectSlotChip}
        defaultDate="2026-12-25"
        defaultPartySize={4}
      />
    );

    await user.type(
      screen.getByPlaceholderText("Ask about tables or menu…"),
      "Patio for 4 and gluten-free?"
    );
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(
        screen.getByText("We have patio seating at 7:00 PM and Gluten-Free Rigatoni.")
      ).toBeInTheDocument();
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://api.example.com/public/venues/the-oak/bot",
      expect.objectContaining({ method: "POST" })
    );
    expect(
      screen.getByText(
        "Please confirm any severe allergies or dietary requirements with your server."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Dinner")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "7:00 PM · Patio · 4" }));
    expect(onSelectSlotChip).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-12-25",
        partySize: 4,
        timeSlot: "2026-12-25T19:00:00",
        sectionId: "sec-patio",
      })
    );
  });

  it("shows an error alert when the bot request fails", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 429 }), { status: 429 })
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), "Any tables?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(screen.getByText("Couldn't answer now.")).toBeInTheDocument();
    });
  });

  it("renders no dialog when closed", () => {
    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open={false}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
