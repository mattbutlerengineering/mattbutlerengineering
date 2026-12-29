import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Rialto from "@mattbutlerengineering/rialto";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  viewerRole: "manager" as "manager" | "host",
  settings: {} as Record<string, unknown>,
  venueId: "v-1",
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: mocks.venueId,
    selectedVenue: { id: mocks.venueId, settings: mocks.settings },
  }),
}));
vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: { viewerRole: mocks.viewerRole } }),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast: vi.fn() }),
}));

import { OwnerNotificationCard } from "./OwnerNotificationCard.js";

const field = () => screen.getByLabelText("Notification email");
const save = () => screen.getByRole("button", { name: "Save email" });
const patchOf = (ownerNotificationEmail: string | null) => ({
  venueId: "v-1",
  data: { settingsPatch: { ownerNotificationEmail } },
});

describe("OwnerNotificationCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.viewerRole = "manager";
    mocks.settings = {};
    mocks.venueId = "v-1";
    mocks.mutateAsync.mockResolvedValue({ id: "v-1" });
  });

  it("saves the address", async () => {
    const user = userEvent.setup();
    render(<OwnerNotificationCard />);
    await user.type(field(), "events@example.com");
    await user.click(save());
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith(patchOf("events@example.com"))
    );
  });

  it("clears the stored address when the field is emptied", async () => {
    mocks.settings = { ownerNotificationEmail: "old@example.com" };
    const user = userEvent.setup();
    render(<OwnerNotificationCard />);
    expect(field()).toHaveValue("old@example.com");
    await user.clear(field());
    await user.click(save());
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith(patchOf(null)));
  });

  it("rejects an invalid address without saving", async () => {
    const user = userEvent.setup();
    render(<OwnerNotificationCard />);
    await user.type(field(), "nope");
    await user.click(save());
    expect(screen.getByText("Enter one email address.")).toBeInTheDocument();
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });

  it("is hidden for hosts", () => {
    mocks.viewerRole = "host";
    const { container } = render(<OwnerNotificationCard />);
    expect(container.firstChild).toBeNull();
  });

  it("keeps a late failure for the venue it was for (#14958)", async () => {
    let failFirst: (error: Error) => void = () => {};
    mocks.mutateAsync.mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)));
    const user = userEvent.setup();
    const { rerender } = render(<OwnerNotificationCard />);
    await user.click(save());

    mocks.venueId = "v-2";
    rerender(<OwnerNotificationCard />);
    expect(save()).toBeEnabled();
    await act(async () => failFirst(new Error("boom")));
    expect(screen.queryByText(/Something went wrong/)).toBeNull();

    mocks.venueId = "v-1";
    rerender(<OwnerNotificationCard />);
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
  });
});
