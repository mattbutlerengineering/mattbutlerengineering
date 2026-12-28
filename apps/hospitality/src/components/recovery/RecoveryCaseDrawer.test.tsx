import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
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
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RecoveryCaseDrawer venueId="v1" recoveryCase={recoveryCase} open onClose={onClose} />
    </QueryClientProvider>
  );
  return onClose;
}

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
  afterEach(async () => {
    await act(async () => {
      await localeRuntime.i18n.changeLanguage("en-US");
    });
  });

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
    expect(screen.getByText("$40.00 deposit, authorized")).toBeInTheDocument();
  });

  it("shows the evidence in the staff member's language and the deposit's own currency (#14471)", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    const base = makeRecoveryCase();
    const { reservationEvents, tableEvents, waitlistEntries, deposit } = base.evidenceSnapshot;
    renderDrawer(vi.fn(), {
      ...base,
      evidenceSnapshot: {
        ...base.evidenceSnapshot,
        reservationEvents: [{ ...reservationEvents[0]!, kind: "no_show" }],
        tableEvents: [{ ...tableEvents[0]!, fromStatus: "AVAILABLE", toStatus: "OCCUPIED" }],
        waitlistEntries: [{ ...waitlistEntries[0]!, status: "seated" }],
        deposit: { ...deposit!, status: "partial_refunded", currency: "eur" },
      },
    });

    expect(screen.getByText("No se presentó")).toBeInTheDocument();
    expect(screen.getByText("disponible a ocupada")).toBeInTheDocument();
    expect(screen.getByText("Grupo de 4, sentado")).toBeInTheDocument();
    expect(screen.getByText(/40\.00.*, reembolsado parcialmente/)).toHaveTextContent(/EUR|€/);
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
      <QueryClientProvider client={new QueryClient()}>
        <RecoveryCaseDrawer
          venueId="v1"
          recoveryCase={makeRecoveryCase({ status: "DRAFTED", resolutionNote })}
          open
          onClose={vi.fn()}
        />
      </QueryClientProvider>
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

  it("stays mounted through its close transition instead of vanishing instantly", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SelectionHarness />
      </QueryClientProvider>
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
      <QueryClientProvider client={queryClient}>
        <ReopenHarness />
      </QueryClientProvider>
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
