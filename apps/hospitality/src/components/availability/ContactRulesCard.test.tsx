import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { VenueSettings } from "@mbe/types";

const mutateAsync = vi.fn();
vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({ mutateAsync, isPending: false }),
}));
const venueContext = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { ContactRulesCard } from "./ContactRulesCard.js";

function renderCard(settings: VenueSettings | null, onDirtyChange = vi.fn()) {
  venueContext.value = { selectedVenueId: "v1", selectedVenue: { id: "v1", settings } };
  render(
    <ToastProvider>
      <ContactRulesCard onDirtyChange={onDirtyChange} />
    </ToastProvider>
  );
  return onDirtyChange;
}

const email = () => screen.getByRole("switch", { name: "Require an email address" });
const phoneSwitch = () => screen.getByRole("switch", { name: "Require a phone number" });
const venuePhone = () => screen.getByLabelText(/Your phone number/);
const saveButton = () => screen.getByRole("button", { name: "Save contact details" });

describe("ContactRulesCard (#15396)", () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({ id: "v1" });
  });

  it("shows what is stored, and says what applies when neither is required", () => {
    renderCard(null);
    expect(email()).not.toBeChecked();
    expect(phoneSwitch()).not.toBeChecked();
    expect(venuePhone()).toHaveValue("");
    expect(screen.getByText("Guests give either one.")).toBeVisible();
    expect(saveButton()).toBeDisabled();
  });

  it("saves only its own three settings, and removes an emptied phone", async () => {
    const onDirtyChange = renderCard({ requireEmail: true, phone: "555 0142", maxPartySize: 6 });
    expect(email()).toBeChecked();
    expect(screen.queryByText("Guests give either one.")).toBeNull();

    fireEvent.click(phoneSwitch());
    fireEvent.change(venuePhone(), { target: { value: "  " } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(saveButton());

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "v1",
      data: { settingsPatch: { requireEmail: true, requirePhone: true, phone: null } },
    });
    expect(saveButton()).toBeDisabled();
  });

  it("refuses a phone the server would refuse", () => {
    renderCard(null);
    fireEvent.change(venuePhone(), { target: { value: "5".repeat(41) } });
    expect(screen.getByText("Use at most 40 characters.")).toBeVisible();
    expect(saveButton()).toBeDisabled();
  });

  it("keeps the change with the reason when the save fails", async () => {
    mutateAsync.mockRejectedValue(new Error("nope"));
    renderCard(null);
    fireEvent.click(email());
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save contact details");
    expect(email()).toBeChecked();
    expect(saveButton()).toBeEnabled();
  });
});
