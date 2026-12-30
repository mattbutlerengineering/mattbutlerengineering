import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeRecoveryCase } from "./recovery-fixtures.js";

const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ recoveryCases: api })),
}));
vi.mock("../../contexts/venue-context-object.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOptionalVenue: () => ({
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  }),
}));

import { RecoveryInbox } from "./RecoveryInbox.js";

function renderInbox() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RecoveryInbox venueId="v1" />
      </QueryClientProvider>
    </MemoryRouter>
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

  it("says which visit each case is about (#15035)", async () => {
    renderInbox();

    const row = await screen.findByRole("button", { name: /Waited 40 minutes/ });
    expect(row).toHaveTextContent("Fri, Nov 20, 1:00 PM · Party of 4 · T4");
  });

  it("shows no visit line for a case without a booking (#15035)", async () => {
    const { evidenceSnapshot } = makeRecoveryCase();
    api.list.mockResolvedValue([
      makeRecoveryCase({ evidenceSnapshot: { ...evidenceSnapshot, reservation: null } }),
    ]);
    renderInbox();

    const row = await screen.findByRole("button", { name: /Waited 40 minutes/ });
    expect(row).not.toHaveTextContent("Party of");
  });

  it("narrows to drafted cases with the quick filter", async () => {
    const user = userEvent.setup();
    renderInbox();
    await screen.findByText("Cold entree");

    await user.click(screen.getByRole("radio", { name: "Drafted" }));

    expect(screen.getByText("Cold entree")).toBeInTheDocument();
    expect(screen.queryByText("Waited 40 minutes for our table")).not.toBeInTheDocument();
  });

  it("lists closed cases on request, with the saved reply and no actions (#15056)", async () => {
    const user = userEvent.setup();
    const dismissed = makeRecoveryCase({ id: "rc_4", status: "DISMISSED", summary: "Wrong table" });
    api.list.mockResolvedValue([
      open,
      { ...resolved, resolutionNote: "Dessert is on us next time." },
      dismissed,
    ]);
    renderInbox();
    await screen.findByText("Waited 40 minutes for our table");

    await user.click(screen.getByRole("radio", { name: "Closed" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Wrong table")).toBeInTheDocument();
    expect(screen.queryByText("Waited 40 minutes for our table")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Already handled/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Dessert is on us next time.")).toBeInTheDocument();
    for (const name of ["Dismiss", "Mark resolved", "Draft reply"]) {
      expect(within(dialog).queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("still reaches closed cases when nothing is waiting (#15056)", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue([resolved]);
    renderInbox();
    await screen.findByText("No cases need recovery");

    await user.click(screen.getByRole("radio", { name: "Closed" }));

    expect(screen.getByText("Already handled")).toBeInTheDocument();
    expect(screen.queryByText("No cases need recovery")).not.toBeInTheDocument();
  });

  it("still says so when a chosen filter meets a venue with no cases (#15056)", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderInbox();
    await screen.findByText("Waited 40 minutes for our table");
    await user.click(screen.getByRole("radio", { name: "Closed" }));

    api.list.mockResolvedValue([]);
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByText("No cases need recovery")).toBeInTheDocument();
  });

  it("shows no filters when there has never been a case", async () => {
    api.list.mockResolvedValue([]);
    renderInbox();

    await screen.findByText("No cases need recovery");
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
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
