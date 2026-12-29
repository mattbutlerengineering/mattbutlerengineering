import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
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

import { RecoveryInbox } from "./RecoveryInbox.js";

function renderInbox() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RecoveryInbox venueId="v1" />
    </QueryClientProvider>
  );
  return { ...view, queryClient };
}

const open = makeRecoveryCase();
const drafted = makeRecoveryCase({
  id: "rc_2",
  status: "DRAFTED",
  summary: "Cold entree",
  evidenceSnapshot: {
    ...makeRecoveryCase().evidenceSnapshot,
    feedback: {
      id: "fb_2",
      rating: 1,
      tags: [],
      comment: null,
      submittedAt: "2026-11-20T22:00:00Z",
    },
  },
});
const resolved = makeRecoveryCase({ id: "rc_3", status: "RESOLVED", summary: "Already handled" });

describe("RecoveryInbox", () => {
  beforeEach(() => {
    api.list.mockReset();
    api.update.mockReset();
    api.list.mockResolvedValue([open, drafted, resolved]);
  });

  it("lists only OPEN and DRAFTED cases with rating and wait-time delta", async () => {
    renderInbox();

    const list = await screen.findByRole("list", { name: "Recovery cases" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Waited 40 minutes for our table")).toBeInTheDocument();
    expect(screen.getByText("Cold entree")).toBeInTheDocument();
    expect(screen.queryByText("Already handled")).not.toBeInTheDocument();
    expect(screen.getByText("2 of 5")).toBeInTheDocument();
    expect(screen.getAllByText("40 min late")).toHaveLength(2);
    expect(api.list).toHaveBeenCalledWith("v1");
  });

  it("narrows to drafted cases with the quick filter", async () => {
    const user = userEvent.setup();
    renderInbox();
    await screen.findByText("Cold entree");

    await user.click(screen.getByRole("radio", { name: "Drafted" }));

    expect(screen.getByText("Cold entree")).toBeInTheDocument();
    expect(screen.queryByText("Waited 40 minutes for our table")).not.toBeInTheDocument();
  });

  it("shows an EmptyState when nothing is open", async () => {
    api.list.mockResolvedValue([resolved]);
    renderInbox();

    expect(await screen.findByText("No cases need recovery")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Recovery cases" })).not.toBeInTheDocument();
  });

  it("shows ErrorRetryBanner on failure and retry reloads the cases", async () => {
    const user = userEvent.setup();
    api.list.mockRejectedValueOnce(new Error("boom"));
    renderInbox();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load recovery cases.");

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Waited 40 minutes for our table")).toBeInTheDocument();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });

  it("keeps the cases on screen when a refresh fails (#14664)", async () => {
    const { queryClient } = renderInbox();
    await screen.findByText("Waited 40 minutes for our table");
    api.list.mockRejectedValue(new Error("boom"));
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load recovery cases.");
    expect(screen.getByText("Waited 40 minutes for our table")).toBeInTheDocument();
  });

  it("opens the case drawer when a case is chosen", async () => {
    const user = userEvent.setup();
    renderInbox();

    await user.click(await screen.findByRole("button", { name: /Waited 40 minutes/ }));

    expect(await screen.findByRole("button", { name: "Draft reply" })).toBeInTheDocument();
  });
});
