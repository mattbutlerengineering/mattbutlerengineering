import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { makeRecoveryCase } from "./recovery-fixtures.js";

const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));
const reservationApi = vi.hoisted(() => ({
  get: vi.fn(async () => ({ id: "res_1", date: "2026-11-20", status: "COMPLETED" })),
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ recoveryCases: api, reservations: reservationApi })),
}));
vi.mock("../../contexts/venue-context-object.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOptionalVenue: () => ({
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  }),
}));

// jsdom's default stub (apps/hospitality/src/test/setup.ts) matches
// prefers-reduced-motion, which skips Drawer's AnimatePresence branch
// (it renders a plain `open ? ... : null` either way). Force full motion
// so the drawer's real exit transition is what's under test below.
function stubMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}
stubMatchMedia(false);

import { RecoveryCaseDrawer } from "./RecoveryCaseDrawer.js";

function renderDrawer(onClose = vi.fn(), recoveryCase = makeRecoveryCase()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 }, mutations: { retry: false } },
  });
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RecoveryCaseDrawer venueId="v1" recoveryCase={recoveryCase} open onClose={onClose} />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return onClose;
}

it("dates each reservation event, since a booking is often made weeks before the visit (#15009)", () => {
  const recoveryCase = makeRecoveryCase();
  const [event] = recoveryCase.evidenceSnapshot.reservationEvents;
  recoveryCase.evidenceSnapshot.reservationEvents = [
    { ...event!, kind: "created", createdAt: "2026-07-02T18:05:00.000Z" },
  ];
  renderDrawer(vi.fn(), recoveryCase);
  const row = screen.getByText("Booked").closest("li")!;
  expect(row.textContent).toMatch(/^Jul [23], \d{1,2}:\d{2}\s[AP]M Booked$/);
});

/** Mirrors how RecoveryInbox derives `recoveryCase`/`open` from a selected id. */
function SelectionHarness() {
  const [selected, setSelected] = useState<ReturnType<typeof makeRecoveryCase> | null>(() =>
    makeRecoveryCase()
  );
  return (
    <RecoveryCaseDrawer
      venueId="v1"
      recoveryCase={selected}
      open={selected !== null}
      onClose={() => setSelected(null)}
    />
  );
}

/**
 * Mirrors re-selecting the SAME case from the inbox list after closing via
 * the drawer's own close control (not Confirm/Dismiss/Resolve) — the path
 * that never calls `apply()` and so never clears `CaseDrawerBody`'s own
 * `reply`/`error` state itself.
 */
function ReopenHarness() {
  const [caseItem] = useState(() => makeRecoveryCase());
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>Reopen</button>
      <RecoveryCaseDrawer
        venueId="v1"
        recoveryCase={open ? caseItem : null}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

describe("RecoveryCaseDrawer", () => {
  beforeEach(() => {
    api.update.mockReset();
    api.update.mockResolvedValue(makeRecoveryCase({ status: "DRAFTED" }));
    reservationApi.get.mockReset();
    reservationApi.get.mockResolvedValue({ id: "res_1", date: "2026-11-20", status: "COMPLETED" });
  });
  afterEach(async () => {
    cleanup();
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it("shows the night-of evidence: events, waitlist, deposit and the guest's note", () => {
    renderDrawer();

    expect(screen.getByText("Too long a wait.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reservation events" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Table events" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Waitlist" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Deposit" })).toBeInTheDocument();
    expect(screen.getByText("No Show")).toBeInTheDocument();
    expect(screen.getByText("Available to Seated")).toBeInTheDocument();
    expect(screen.getByText("Party of 4, Seated")).toBeInTheDocument();
  });

  it("says which visit it was and links to that booking (#15035)", async () => {
    renderDrawer();

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Fri, Nov 20, 1:00 PM · Party of 4 · T4");
    expect(await within(dialog).findByRole("link", { name: "View on Timeline" })).toHaveAttribute(
      "href",
      "/timeline?date=2026-11-20&selected=res_1"
    );
    expect(reservationApi.get).toHaveBeenCalledWith("res_1");
  });

  it.each([
    ["CANCELLED", "Cancelled"],
    ["NO_SHOW", "No Show"],
  ])(
    "a %s booking says so and still opens on the Timeline, where the guest's contact is (#15190)",
    async (status, word) => {
      reservationApi.get.mockResolvedValue({ id: "res_1", date: "2026-11-20", status });
      renderDrawer();

      expect(await screen.findByText(`Booking status: ${word}`)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "View on Timeline" })).toHaveAttribute(
        "href",
        "/timeline?date=2026-11-20&selected=res_1"
      );
    }
  );

  it("links to the day the booking moved to, not the day frozen in the case (#15085)", async () => {
    reservationApi.get.mockResolvedValue({ id: "res_1", date: "2026-11-27", status: "CONFIRMED" });
    renderDrawer();

    expect(await screen.findByRole("link", { name: "View on Timeline" })).toHaveAttribute(
      "href",
      "/timeline?date=2026-11-27&selected=res_1"
    );
  });

  it("offers no link or state for a booking it cannot read, such as another venue's (#15085)", async () => {
    reservationApi.get.mockRejectedValue(
      Object.assign(new Error("not found"), { statusCode: 404 })
    );
    renderDrawer();

    await vi.waitFor(() => expect(reservationApi.get).toHaveBeenCalled());
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/Booking status/)).not.toBeInTheDocument();
  });

  it("keeps the link, by the day the case knows, when the server can't read the booking (#15190)", async () => {
    reservationApi.get.mockRejectedValue(Object.assign(new Error("down"), { statusCode: 500 }));
    renderDrawer();

    expect(await screen.findByRole("link", { name: "View on Timeline" })).toHaveAttribute(
      "href",
      "/timeline?date=2026-11-20&selected=res_1"
    );
  });

  it("speaks the booking state in fr-CA (#15085)", async () => {
    localeRuntime.i18n.addResourceBundle("fr-CA", "translation", frCA, true, true);
    await localeRuntime.i18n.changeLanguage("fr-CA");
    reservationApi.get.mockResolvedValue({ id: "res_1", date: "2026-11-20", status: "CANCELLED" });
    renderDrawer();

    expect(await screen.findByText(/^Statut de la réservation\s*:/)).toBeInTheDocument();
  });

  it("offers no booking link when the case has no booking (#15035)", () => {
    const { evidenceSnapshot } = makeRecoveryCase();
    renderDrawer(
      vi.fn(),
      makeRecoveryCase({ evidenceSnapshot: { ...evidenceSnapshot, reservation: null } })
    );

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(reservationApi.get).not.toHaveBeenCalled();
  });

  it("shows the topics the guest picked beside their comment (#15035)", () => {
    const { evidenceSnapshot } = makeRecoveryCase();
    const feedback = { ...evidenceSnapshot.feedback!, tags: ["service", "pacing"] };
    renderDrawer(
      vi.fn(),
      makeRecoveryCase({ evidenceSnapshot: { ...evidenceSnapshot, feedback } })
    );

    expect(screen.getByText("Too long a wait.")).toBeInTheDocument();
    expect(screen.getByText("Service, Pacing")).toBeInTheDocument();
  });

  it("gives the deposit in its own currency, with the word booking details use (#14471)", () => {
    // The venue trades in CAD now; this deposit was taken in euros.
    const base = makeRecoveryCase();
    const deposit = { ...base.evidenceSnapshot.deposit!, currency: "EUR" };
    renderDrawer(
      vi.fn(),
      makeRecoveryCase({ evidenceSnapshot: { ...base.evidenceSnapshot, deposit } })
    );

    expect(screen.getByText("€40.00 deposit, Authorized")).toBeInTheDocument();
  });

  it("names the table upgrade fee charged after the visit (#14805)", () => {
    const base = makeRecoveryCase();
    const deposit = {
      ...base.evidenceSnapshot.deposit!,
      status: "partial_refunded",
      upgradeFeeChargedCents: 1500,
    };
    renderDrawer(
      vi.fn(),
      makeRecoveryCase({ evidenceSnapshot: { ...base.evidenceSnapshot, deposit } })
    );

    expect(
      screen.getByText("$40.00 deposit, only the $15.00 table upgrade fee was charged")
    ).toBeInTheDocument();
  });

  it.each([
    ["es-MX", ["No asistió", "Disponible a Ocupada", "Grupo de 4, Sentado"], /Autorizado$/, esMX],
    ["fr-CA", ["Absent", "Disponible à Occupée", "Groupe de 4, Installé"], /Autorisé$/, frCA],
  ])("speaks %s throughout the evidence (#14471)", async (tag, words, deposit, catalog) => {
    localeRuntime.i18n.addResourceBundle(tag, "translation", catalog, true, true);
    await localeRuntime.i18n.changeLanguage(tag);

    renderDrawer();

    for (const word of words) expect(screen.getByText(word)).toBeInTheDocument();
    expect(screen.getByText(deposit)).toBeInTheDocument();
  });

  it("still shows a status this build does not know", () => {
    const base = makeRecoveryCase();
    const deposit = { ...base.evidenceSnapshot.deposit!, status: "under_review" };
    renderDrawer(
      vi.fn(),
      makeRecoveryCase({ evidenceSnapshot: { ...base.evidenceSnapshot, deposit } })
    );

    expect(screen.getByText(/deposit, under review$/)).toBeInTheDocument();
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

  it("goes on from the saved reply, not the stock text (#14439)", async () => {
    const user = userEvent.setup();
    const resolutionNote = "Sorry about the cold soup, Ana. Dessert is on us next time.";
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <RecoveryCaseDrawer
            venueId="v1"
            recoveryCase={makeRecoveryCase({ status: "DRAFTED", resolutionNote })}
            open
            onClose={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Draft reply" }));

    expect(screen.getByRole("textbox", { name: "Reply preview" })).toHaveValue(resolutionNote);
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
    expect(api.update).not.toHaveBeenCalled();
    await act(async () => goAhead("Mark resolved"));

    await vi.waitFor(() =>
      expect(api.update).toHaveBeenCalledWith("v1", "rc_1", { status: "RESOLVED" })
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("leaves another case open when an earlier one finishes saving", async () => {
    let finish = (_case: unknown) => {};
    api.update.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const onClose = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const drawer = (id: string) => (
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <RecoveryCaseDrawer
            venueId="v1"
            recoveryCase={makeRecoveryCase({ id })}
            open
            onClose={onClose}
          />
        </QueryClientProvider>
      </MemoryRouter>
    );
    const { rerender } = render(drawer("case-1"));
    await userEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
    await act(async () => goAhead("Mark resolved"));
    rerender(drawer("case-2"));
    await act(async () => finish(makeRecoveryCase({ id: "case-1" })));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("dismisses the case", async () => {
    const user = userEvent.setup();
    renderDrawer();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await act(async () => goAhead("Dismiss"));

    await vi.waitFor(() =>
      expect(api.update).toHaveBeenCalledWith("v1", "rc_1", { status: "DISMISSED" })
    );
  });

  it("surfaces a failed update in an alert and stays open", async () => {
    const user = userEvent.setup();
    api.update.mockRejectedValue(new Error("boom"));
    const onClose = renderDrawer();

    await user.click(screen.getByRole("button", { name: "Mark resolved" }));
    await act(async () => goAhead("Mark resolved"));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn't update this case.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open while a save runs, so a failure is never lost (#14972)", async () => {
    let fail: (reason: Error) => void = () => {};
    api.update.mockImplementation(() => new Promise((_resolve, reject) => (fail = reject)));
    const user = userEvent.setup();
    const onClose = renderDrawer();
    const resolve = screen.getByRole("button", { name: "Mark resolved" });
    await user.click(resolve);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Mark resolved" })
    );
    expect(resolve).toHaveAttribute("aria-disabled", "true");
    await vi.waitFor(() => expect(resolve).toHaveFocus());

    await user.click(resolve);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await user.keyboard("{Escape}");
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => fail(new Error("boom")));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the typed reply while it is being saved (#14972)", async () => {
    api.update.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderDrawer();
    await user.click(screen.getByRole("button", { name: "Draft reply" }));
    const reply = screen.getByRole("textbox");
    await user.type(reply, " See you soon.");
    await user.click(screen.getByRole("button", { name: "Confirm draft" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.type(reply, "x");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toMatch(/See you soon\.$/);
  });

  it("stays mounted through its close transition instead of vanishing instantly", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <SelectionHarness />
        </QueryClientProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Close" }));

    // The parent nulls out `recoveryCase` the instant `onClose` fires (as
    // RecoveryInbox does): the drawer must still be mid-exit here, not gone.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("drops a stale reply preview when the same case is reopened after closing", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <ReopenHarness />
        </QueryClientProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(screen.getByRole("textbox", { name: "Reply preview" })).toBeInTheDocument();

    // Close via the drawer's own close control, not Confirm/Dismiss/Resolve —
    // that path never calls apply(), so it never clears `reply` itself.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Reopen" }));

    expect(screen.queryByRole("textbox", { name: "Reply preview" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reservation events" })).toBeInTheDocument();
  });
});
