import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { ManageSlotAlertPage } from "./ManageSlotAlertPage.js";

const getPublicConfig = vi.fn();
vi.mock("../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({
    venues: { getPublicConfig },
    publicVenue: {
      slotAlertStatus: async () => ({
        id: "alert-1",
        status: "WAITING",
        date: "2027-01-15",
        partySize: 2,
        windowStartMin: 1080,
        windowEndMin: 1200,
        offeredStartTime: null,
        offerExpiresAt: null,
      }),
    },
  }),
}));

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/slot-alerts/manage?venue=the-oak-table&token=tok"]}>
        <ManageSlotAlertPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// A guest can have alerts at several venues (#15328).
describe("ManageSlotAlertPage", () => {
  it("says which venue the alert is for, above the status", async () => {
    getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
    });
    renderPage();

    const venue = await screen.findByText("The Oak Table");
    const status = await screen.findByRole("heading", { level: 1, name: "Waiting for an opening" });
    expect(venue.compareDocumentPosition(status)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await waitFor(() => expect(document.title).toContain("The Oak Table"));
  });

  it("still shows the alert when the venue cannot be loaded", async () => {
    getPublicConfig.mockRejectedValue(new Error("down"));
    renderPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Waiting for an opening" })
    ).toBeInTheDocument();
    expect(document.title).toBe("Manage Opening Request");
  });
});
