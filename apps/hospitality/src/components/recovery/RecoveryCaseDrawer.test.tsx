import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeRecoveryCase } from "./recovery-fixtures.js";

const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ recoveryCases: api })),
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: vi.fn(() => ({
    selectedVenueId: "v1",
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  })),
}));

import { RecoveryCaseDrawer } from "./RecoveryCaseDrawer.js";

function renderDrawer(onClose = vi.fn(), recoveryCase = makeRecoveryCase()) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RecoveryCaseDrawer venueId="v1" recoveryCase={recoveryCase} open onClose={onClose} />
    </QueryClientProvider>
  );
  return onClose;
}

describe("RecoveryCaseDrawer", () => {
  beforeEach(() => {
    api.update.mockReset();
    api.update.mockResolvedValue(makeRecoveryCase({ status: "DRAFTED" }));
  });

  it("shows the night-of evidence: events, waitlist, deposit and the guest's note", () => {
    renderDrawer();

    expect(screen.getByText("Too long a wait.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reservation events" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Table events" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Waitlist" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Deposit" })).toBeInTheDocument();
    expect(screen.getByText(/held/i)).toBeInTheDocument();
  });

  it("previews the draft reply and only saves it after the host confirms", async () => {
    const user = userEvent.setup();
    renderDrawer();

    await user.click(screen.getByRole("button", { name: "Draft reply" }));

    const preview = screen.getByRole("textbox", { name: "Reply preview" });
    expect((preview as HTMLTextAreaElement).value).toContain("40 minutes");
    expect(api.update).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm draft" }));

    expect(api.update).toHaveBeenCalledWith("v1", "rc_1", {
      status: "DRAFTED",
      resolutionNote: (preview as HTMLTextAreaElement).value,
    });
  });

  it("cancelling the preview writes nothing", async () => {
    const user = userEvent.setup();
    renderDrawer();

    await user.click(screen.getByRole("button", { name: "Draft reply" }));
    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(api.update).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Reply preview" })).not.toBeInTheDocument();
  });

  it("marks the case resolved and closes", async () => {
    const user = userEvent.setup();
    const onClose = renderDrawer();

    await user.click(screen.getByRole("button", { name: "Mark resolved" }));

    expect(api.update).toHaveBeenCalledWith("v1", "rc_1", { status: "RESOLVED" });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("dismisses the case", async () => {
    const user = userEvent.setup();
    renderDrawer();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(api.update).toHaveBeenCalledWith("v1", "rc_1", { status: "DISMISSED" });
  });

  it("surfaces a failed update in an alert and stays open", async () => {
    const user = userEvent.setup();
    api.update.mockRejectedValue(new Error("boom"));
    const onClose = renderDrawer();

    await user.click(screen.getByRole("button", { name: "Mark resolved" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn't update this case.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
