import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityChangeEntry } from "@mbe/types";

const changes = vi.hoisted(() => vi.fn());
const config = vi.hoisted(() => vi.fn());
const mutateAsync = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());

vi.mock("../../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: config,
}));
vi.mock("../../hooks/useAvailability.js", () => ({
  useAvailabilityChanges: changes,
  useAvailabilityConfig: config,
  useRevertAvailabilityChange: () => ({ mutateAsync, isPending: false }),
}));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
// The stranded-bookings dialog keeps to the venue the refusal came from.
vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
import type * as Rialto from "@mattbutlerengineering/rialto";
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast, dismiss: vi.fn() }),
}));

import { AvailabilityHistoryPage } from "./AvailabilityHistoryPage.js";
import { StrandedRevertDialog } from "./StrandedRevertDialog.js";

// jsdom cannot compute colour contrast; token contrast is covered in rialto.
const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const entry = (over: Partial<AvailabilityChangeEntry>): AvailabilityChangeEntry => ({
  id: "chg-2",
  actorId: "auth0|me",
  at: "2026-10-25T18:00:00.000Z",
  kind: "config",
  summary: "Availability updated: 1 added, 0 changed, 0 removed",
  affectedFrom: "2026-11-06",
  affectedTo: "2026-11-06",
  notifiedGuests: false,
  revertedById: null,
  revertible: true,
  ...over,
});

const NEWEST = entry({});
const OLDER = entry({
  id: "chg-1",
  actorId: "auth0|ana",
  summary: "Availability updated: 0 added, 2 changed, 0 removed",
  revertible: false,
});

function loaded(items: AvailabilityChangeEntry[], over: object = {}) {
  changes.mockReturnValue({
    items,
    isLoading: false,
    error: null,
    hasMore: false,
    isLoadingMore: false,
    showMore: vi.fn(),
    retry: vi.fn(),
    ...over,
  });
}

type Props = React.ComponentProps<typeof AvailabilityHistoryPage>;

function renderPage(props: Partial<Props> = {}) {
  const onOpenDay = vi.fn();
  const utils = render(
    <main>
      <AvailabilityHistoryPage
        venueId="venue-1"
        viewerRole="manager"
        onOpenDay={onOpenDay}
        {...props}
      />
    </main>
  );
  return { ...utils, onOpenDay };
}

describe("AvailabilityHistoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom has no scrollIntoView; the Select's listbox calls it when it opens.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    config.mockReturnValue({ data: { version: 7 } });
    loaded([NEWEST, OLDER]);
  });

  it("is a page with a History heading, not a dialog", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "History" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
  });

  it("lists entries newest first, saying who and what in plain words", () => {
    renderPage();
    const dialog = screen.getByTestId("history-page");
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Availability updated: 1 added, 0 changed, 0 removed");
    expect(rows[0]).toHaveTextContent(/by you/i);
    // The list can be filtered back over years (#14712).
    expect(rows[0]).toHaveTextContent(/Oct 25, 2026/);
    expect(rows[1]).toHaveTextContent(/by a teammate/i);
  });

  it("words a Friday-only regular-week change with Fri and the start date, and shows the summary of an unknown code", () => {
    loaded([
      entry({
        id: "chg-4",
        summary: "Regular hours changed on Fri from 2026-11-06: 0 added, 1 changed, 0 removed",
        detail: { code: "regular_week_changed", startsOn: "2026-11-06", weekdays: [5] },
      }),
      entry({
        id: "chg-3",
        summary: "Something a newer server says",
        detail: { code: "week_rearranged", startsOn: "2026-11-06", weekdays: [5] },
      }),
    ]);
    renderPage();
    const rows = within(screen.getByTestId("history-page")).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Changed regular hours from Nov 6: Fri");
    expect(rows[1]).toHaveTextContent("Something a newer server says");
  });

  it("names the person when the server does, and keeps 'by you' for the viewer", () => {
    loaded([
      entry({ id: "mine", actorName: "Me Myself" }),
      entry({ id: "ana", actorId: "auth0|ana", actorName: "Ana Ruiz", revertible: false }),
      entry({ id: "gone", actorId: "auth0|gone", actorName: null, revertible: false }),
    ]);
    renderPage();
    const rows = within(screen.getByTestId("history-page")).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/by you/i);
    expect(rows[0]).not.toHaveTextContent("Me Myself");
    expect(rows[1]).toHaveTextContent(/by Ana Ruiz/);
    expect(rows[2]).toHaveTextContent(/by a teammate/i);
  });

  // The button reads "Undo" (availability-hub C2.6); it still sends the same revert call.
  it("offers Undo only where the server says it is possible, and only to a Manager", () => {
    renderPage();
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("lists that day's changes when only one day of the range is picked", () => {
    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Made between" }));
    const day = screen.getAllByRole("gridcell").flatMap((cell) => {
      const found = cell.matches("[data-date]") ? cell : cell.querySelector("[data-date]");
      return found ? [found] : [];
    })[10]!;
    const date = day.getAttribute("data-date");
    fireEvent.click(day);
    expect(changes.mock.lastCall![0].query).toMatchObject({ from: date, to: date });
  });

  it("removes a picked date range again", async () => {
    renderPage();
    const field = screen.getByRole("combobox", { name: "Made between" });
    expect(screen.queryByRole("button", { name: "Clear dates" })).not.toBeInTheDocument();

    fireEvent.click(field);
    const days = screen.getAllByRole("gridcell").flatMap((cell) => {
      const day = cell.matches("[data-date]") ? cell : cell.querySelector("[data-date]");
      return day ? [day] : [];
    });
    fireEvent.click(days[10]!);
    fireEvent.click(days[12]!);
    await waitFor(() => expect(screen.queryByRole("grid")).not.toBeInTheDocument());
    expect(changes.mock.lastCall![0].query).toHaveProperty("from");

    fireEvent.click(screen.getByRole("button", { name: "Clear dates" }));

    expect(changes.mock.lastCall![0].query).not.toHaveProperty("from");
    expect(changes.mock.lastCall![0].query).not.toHaveProperty("to");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
  });

  it("shows a Host the history without any Undo", () => {
    renderPage({ viewerRole: "host" });
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("reverts against the version it read and confirms with a toast", async () => {
    mutateAsync.mockResolvedValue({ version: 8, changeId: "chg-3" });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        changeId: "chg-2",
        expectedVersion: 7,
      })
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Change undone" }))
    );
  });

  it("explains a change that told guests, in words rather than a code", async () => {
    mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "guests-notified",
        } as never,
        "POST",
        "/revert"
      )
    );
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: "error",
          title: expect.stringMatching(/told guests/i),
        })
      )
    );
  });

  it("names each stranded booking with a link, outside the alert, when Undo is refused", async () => {
    mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "stranded-bookings",
          reservations: [
            {
              id: "res-okafor",
              startTime: "2026-10-31T01:30:00.000Z",
              partySize: 4,
              reason: "closed",
              guestName: "Okafor",
              serviceDate: "2026-10-30",
            },
          ],
        } as never,
        "POST",
        "/revert"
      )
    );
    render(
      <main>
        <AvailabilityHistoryPage venueId="venue-1" viewerRole="manager" onOpenDay={vi.fn()} />
        <StrandedRevertDialog />
      </main>
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    const link = await screen.findByRole("link", { name: /Okafor/ });
    expect(link.getAttribute("href")).toMatch(/selected=res-okafor$/);
    expect(link.closest('[role="alert"]')).toBeNull();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }));
  });

  it("keeps focus on Undo while it is in flight, so closing the list returns to it", async () => {
    const refusal = new ApiClientError(
      {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "x",
        code: "stranded-bookings",
        reservations: [
          {
            id: "res-okafor",
            startTime: "2026-10-31T01:30:00.000Z",
            partySize: 4,
            reason: "closed",
            guestName: "Okafor",
            serviceDate: "2026-10-30",
          },
        ],
      } as never,
      "POST",
      "/revert"
    );
    let reject: (reason: unknown) => void = () => undefined;
    mutateAsync.mockReturnValue(
      new Promise((_, r) => {
        reject = r;
      })
    );
    render(
      <main>
        <AvailabilityHistoryPage venueId="venue-1" viewerRole="manager" onOpenDay={vi.fn()} />
        <StrandedRevertDialog />
      </main>
    );
    const revertButton = screen.getByRole("button", { name: "Undo" });
    revertButton.focus();
    fireEvent.click(revertButton);

    // In flight: it is not pressable again, but it has not gone from the keyboard.
    expect(revertButton).toHaveAttribute("aria-disabled", "true");
    expect(revertButton).not.toBeDisabled();
    expect(revertButton).toHaveFocus();
    fireEvent.click(revertButton);
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    reject(refusal);
    await screen.findByRole("link", { name: /Okafor/ });
    const list = screen.getByRole("dialog", { name: "These bookings would lose their service" });
    fireEvent.click(within(list).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(revertButton).toHaveFocus());
  });

  it("marks entries that told guests or were already undone", () => {
    loaded([
      entry({ id: "a", notifiedGuests: true, revertible: false }),
      entry({ id: "b", revertedById: "z", revertible: false }),
      entry({ id: "c", inverseVersion: 1, revertible: false }),
    ]);
    renderPage();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Guests were told");
    expect(rows[1]).toHaveTextContent("Undone");
    expect(rows[2]).toHaveTextContent("Before hours fold — read-only");
    expect(within(rows[2]!).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("links an entry to its day", () => {
    const { onOpenDay } = renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: "View day" })[0]!);
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-06");
  });

  it("says so when nothing has changed yet", () => {
    loaded([]);
    renderPage();
    expect(screen.getByText("No changes yet.")).toBeInTheDocument();
  });

  it("shows a skeleton while loading, and a retry with technical details when the read fails", () => {
    loaded([], { isLoading: true });
    const { unmount } = renderPage();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    unmount();
    const retry = vi.fn();
    loaded([], { error: new Error("x"), retry });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByText("x")).toBeInTheDocument();
  });

  it("offers Show more only while older changes remain (#14473)", () => {
    const showMore = vi.fn();
    loaded([NEWEST, OLDER], { hasMore: true, showMore });
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(showMore).toHaveBeenCalledTimes(1);
    unmount();
    loaded([NEWEST, OLDER]);
    renderPage();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("keeps the entries on screen when reading older ones fails (#14473)", () => {
    const retry = vi.fn();
    loaded([NEWEST, OLDER], { hasMore: true, error: new Error("x"), retry });
    renderPage();
    expect(within(screen.getByTestId("history-page")).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("asks for only the viewer's own changes when filtered to Me", () => {
    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Person" }));
    fireEvent.click(screen.getByRole("option", { name: "Only me" }));
    expect(changes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ actorId: "auth0|me" }),
      })
    );
  });

  it.each([
    ["Closures", "closure"],
    ["Reopenings", "reopen"],
    ["Tonight changes", "tonight"],
    ["Tonight ended", "tonight_end"],
  ])("asks for kind %s when the Type filter picks it", (label, kind) => {
    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Type" }));
    fireEvent.click(screen.getByRole("option", { name: label }));
    expect(changes).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ kind }) })
    );
  });

  describe("entries worded on the client from structured fields", () => {
    const closure = (over: Partial<AvailabilityChangeEntry>) =>
      entry({
        kind: "closure",
        summary: "Closure saved for 2026-12-24: 14 cancelled, 0 moved, 0 kept",
        affectedFrom: "2026-12-24",
        affectedTo: "2026-12-24",
        outcome: { cancelled: 14, moved: 0, kept: 0, closeEarly: false },
        ...over,
      });
    const firstRow = () => screen.getAllByRole("listitem")[0]!;

    it("words a closure with a full date and the cancelled count, never the stored English", () => {
      loaded([closure({})]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed Thu, Dec 24: 14 bookings cancelled");
      expect(firstRow()).not.toHaveTextContent("2026-12-24");
      expect(firstRow()).not.toHaveTextContent("Closure saved for");
    });

    it("names a date range, joins the outcomes and singularises one booking", () => {
      loaded([
        closure({
          affectedTo: "2026-12-26",
          outcome: { cancelled: 1, moved: 2, kept: 1, closeEarly: false },
        }),
      ]);
      renderPage();
      expect(firstRow()).toHaveTextContent(
        "Closed Thu, Dec 24 to Sat, Dec 26: 1 booking cancelled, 2 bookings moved, and 1 booking kept"
      );
    });

    it("words the edited rule's own dates, not the wider range a series edit touched", () => {
      loaded([
        closure({
          affectedFrom: "2026-09-07",
          affectedTo: null,
          outcome: {
            cancelled: 0,
            moved: 0,
            kept: 0,
            closeEarly: false,
            startsOn: "2026-11-02",
            endsOn: "2026-11-02",
          },
        }),
      ]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed Mon, Nov 2: no bookings affected");
    });

    it("says onward when the closure has no end", () => {
      loaded([
        closure({
          outcome: {
            cancelled: 2,
            moved: 0,
            kept: 0,
            closeEarly: false,
            startsOn: "2026-11-02",
            endsOn: null,
          },
        }),
      ]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed from Mon, Nov 2 onward: 2 bookings cancelled");
    });

    it("says onward for an open-ended row saved before the rule's dates were recorded", () => {
      loaded([closure({ affectedTo: null })]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed from Thu, Dec 24 onward: 14 bookings cancelled");
    });

    it("uses singular forms for a single moved and a single kept booking", () => {
      loaded([closure({ outcome: { cancelled: 0, moved: 1, kept: 1, closeEarly: false } })]);
      renderPage();
      expect(firstRow()).toHaveTextContent(
        "Closed Thu, Dec 24: 1 booking moved and 1 booking kept"
      );
    });

    it("says when no booking was affected", () => {
      loaded([closure({ outcome: { cancelled: 0, moved: 0, kept: 0, closeEarly: false } })]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed Thu, Dec 24: no bookings affected");
    });

    it("words a reopening from its kind and date", () => {
      loaded([
        entry({
          kind: "reopen",
          summary: "Closure reopened (2026-12-24)",
          affectedFrom: "2026-12-24",
          affectedTo: "2026-12-24",
        }),
      ]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Reopened Thu, Dec 24");
      expect(firstRow()).not.toHaveTextContent("Closure reopened");
    });

    it("words a close-early as closing early", () => {
      loaded([
        closure({
          summary: "Closing early 2026-10-26: 1 cancelled, 0 moved, 0 kept",
          affectedFrom: "2026-10-26",
          affectedTo: "2026-10-26",
          outcome: { cancelled: 1, moved: 0, kept: 0, closeEarly: true },
        }),
      ]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Closed early Mon, Oct 26: 1 booking cancelled");
    });

    it("falls back to the stored summary for a closure row saved without counts", () => {
      loaded([closure({ outcome: undefined })]);
      renderPage();
      expect(firstRow()).toHaveTextContent(
        "Closure saved for 2026-12-24: 14 cancelled, 0 moved, 0 kept"
      );
    });

    it("falls back to the stored summary for kinds it does not word", () => {
      loaded([NEWEST]);
      renderPage();
      expect(firstRow()).toHaveTextContent("Availability updated: 1 added, 0 changed, 0 removed");
    });
  });

  it("has no axe violations", async () => {
    renderPage();
    expect((await axe(document.body, AXE_OPTIONS)).violations).toEqual([]);
  });

  it("ignores synchronous double-click while reverting an entry", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderPage();

    const btn = screen.getByRole("button", { name: "Undo" });
    act(() => {
      btn.click();
      btn.click();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ version: 8, changeId: "chg-3" });
    });
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Change undone" }))
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
  });
});
