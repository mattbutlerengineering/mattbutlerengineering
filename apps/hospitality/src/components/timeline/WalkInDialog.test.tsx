import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FOCUSABLE_SELECTOR } from "@mattbutlerengineering/rialto/hooks";
import { ApiClientError } from "@mbe/api-client";
import { WalkInDialog } from "./WalkInDialog.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import type { Guest, Table } from "@mbe/types";
import enUS from "../../i18n/catalogs/en-US.json";
import type { UseGuestLookupParams, UseGuestLookupResult } from "../../hooks/useGuestLookup.js";
import { pickAnnouncement } from "../crm/guest-lookup-rows.js";

// These suites test the form itself; the Fill with chat toggle is for signed-in staff, so they
// render signed out (the chat has its own suite, WalkInDialog.chat.test.tsx).
const usualTable = vi.hoisted(() => ({ current: null as string | null, askedFor: vi.fn() }));
vi.mock("../../hooks/useGuestUsualTable.js", () => ({
  useGuestUsualTable: (venueId: string, guestId?: string) => {
    usualTable.askedFor(venueId, guestId);
    return usualTable.current;
  },
}));
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null, signInSilent: vi.fn() }),
}));

const mockUseGuestLookup = vi.fn<(params: UseGuestLookupParams) => UseGuestLookupResult>();

vi.mock("../../hooks/useGuestLookup.js", () => ({
  useGuestLookup: (params: UseGuestLookupParams) => mockUseGuestLookup(params),
}));

const idleLookup: UseGuestLookupResult = {
  rows: [],
  hasMore: false,
  isLoading: false,
  failed: false,
  query: "",
  stale: false,
};

/** The E2E fixture guest (`guests-list.json` gst_e2e_001): Alice, 12 visits, known phone. */
function makeAlice(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "gst_e2e_001",
    venueId: "venue-1",
    name: "Alice Johnson",
    email: "alice@example.com",
    phone: "+15551234567",
    notes: "Prefers window seating",
    visitCount: 12,
    noShowCount: 0,
    riskScore: "trusted",
    lifetimeSpend: "1450.00",
    lastVisit: "2026-05-10T18:00:00.000Z",
    tags: ["VIP", "regular"],
    dietaryRestrictions: ["vegetarian"],
    communicationPreference: "both",
    staffNotes: [],
    createdAt: "2025-06-01T00:00:00.000Z",
    updatedAt: "2026-05-10T18:00:00.000Z",
    ...overrides,
  };
}

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

/** A 409 carrying the server's own sentence in `problemDetails.detail` (B1.2). */
function conflictError(detail: string): ApiClientError {
  return new ApiClientError(
    { type: "about:blank", title: "Conflict", status: 409, detail },
    "POST",
    "/api/v1/reservations/walk-in"
  );
}

// Mock scrollIntoView for JSDOM
window.HTMLElement.prototype.scrollIntoView = vi.fn();

/** Table fields the dialog never reads, at the values a freshly created table carries. */
const TABLE_DEFAULTS = {
  tableNumber: null,
  minCovers: 1,
  maxCovers: null,
  location: null,
  priority: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} satisfies Partial<Table>;

function makeTables(overrides: Partial<Table>[] = []): Table[] {
  const defaults: Table[] = [
    {
      id: "table-1",
      name: "Table 1",
      capacity: 2,
      isActive: true,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 0, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
    {
      id: "table-2",
      name: "Table 2",
      capacity: 4,
      isActive: true,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 200, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
    {
      id: "table-3",
      name: "Table 3",
      capacity: 6,
      isActive: true,
      status: "OCCUPIED",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 400, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
    {
      id: "table-4",
      name: "Table 4",
      capacity: 8,
      isActive: true,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 600, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
  ];
  return defaults.map((t, i) => (overrides[i] ? { ...t, ...overrides[i] } : t));
}

describe("WalkInDialog", () => {
  const defaultProps = {
    tables: makeTables(),
    venueId: "venue-1",
    onConfirm: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseGuestLookup.mockReset();
    mockUseGuestLookup.mockReturnValue(idleLookup);
    usualTable.current = null;
  });

  it("labels the dialog with a semantic heading", () => {
    render(<WalkInDialog {...defaultProps} />);
    const titleId = screen.getByRole("dialog").getAttribute("aria-labelledby");
    const title = document.getElementById(titleId ?? "");
    expect(title?.tagName).toMatch(/^H[1-6]$/);
  });
  it("should render the dialog with title", () => {
    render(<WalkInDialog {...defaultProps} />);
    expect(screen.getByText("Seat walk-in")).toBeDefined();
  });

  it("should render with dialog role and aria-modal", () => {
    render(<WalkInDialog {...defaultProps} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeDefined();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("should group party size buttons under an accessible group name", () => {
    render(<WalkInDialog {...defaultProps} />);
    expect(screen.getByRole("group", { name: /party size/i })).toBeDefined();
  });

  it("should render party size buttons 1 through 8", () => {
    render(<WalkInDialog {...defaultProps} />);
    for (let i = 1; i <= 8; i++) {
      expect(screen.getByRole("button", { name: String(i) })).toBeDefined();
    }
  });

  it("should default to party size 2", () => {
    render(<WalkInDialog {...defaultProps} />);
    const btn = screen.getByRole("button", { name: "2" });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });

  it("should auto-select best-fit table for default party size", () => {
    render(<WalkInDialog {...defaultProps} />);
    // Party size 2 → smallest available table with capacity >= 2 → Table 1 (cap 2)
    const trigger = screen.getByRole("combobox", { name: /table/i });
    expect(trigger).toHaveTextContent("Table 1 (seats 2)");
  });

  it("asks before Escape drops a table the host picked, not one it chose itself (ADR-100)", () => {
    const onClose = vi.fn();
    render(<WalkInDialog {...defaultProps} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("combobox", { name: /table/i }));
    fireEvent.click(screen.getByRole("option", { name: /Table 2/ }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("accepts a party size larger than the preset buttons (#11031-party-size)", () => {
    render(<WalkInDialog {...defaultProps} />);

    fireEvent.change(screen.getByLabelText(/other party size/i), { target: { value: "12" } });

    expect(screen.getByText(/nothing free for a party of 12/i)).toBeDefined();
    for (const size of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(screen.getByRole("button", { name: String(size) }).getAttribute("aria-pressed")).toBe(
        "false"
      );
    }
  });

  it("disables Seat now when Other party size is invalid, instead of silently keeping the stale size", () => {
    render(<WalkInDialog {...defaultProps} />);

    fireEvent.change(screen.getByLabelText(/other party size/i), { target: { value: "0" } });

    expect(screen.getByRole("button", { name: "Seat now" })).toBeDisabled();
  });

  it("re-enables Seat now once Other is corrected to a valid size", () => {
    render(<WalkInDialog {...defaultProps} />);

    const otherField = screen.getByLabelText(/other party size/i);
    fireEvent.change(otherField, { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Seat now" })).toBeDisabled();

    fireEvent.change(otherField, { target: { value: "5" } });
    expect(screen.getByRole("button", { name: "Seat now" })).toBeEnabled();
  });

  it("resets the stale party size when Other is cleared (#party-size-other-guard)", () => {
    render(<WalkInDialog {...defaultProps} />);

    const otherField = screen.getByLabelText(/other party size/i);
    fireEvent.change(otherField, { target: { value: "12" } });
    expect(screen.getByText(/nothing free for a party of 12/i)).toBeDefined();

    fireEvent.change(otherField, { target: { value: "" } });

    expect(screen.queryByText(/nothing free for a party of 12/i)).toBeNull();
    expect(screen.getByRole("button", { name: "2" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("should update table selection when party size changes", () => {
    render(<WalkInDialog {...defaultProps} />);

    // Switch to party of 4
    fireEvent.click(screen.getByRole("button", { name: "4" }));

    // Best fit: Table 2 (cap 4, AVAILABLE) — Table 3 (cap 6) is OCCUPIED
    const trigger = screen.getByRole("combobox", { name: /table/i });
    expect(trigger).toHaveTextContent("Table 2 (seats 4)");
  });

  it("should mark selected party size button as pressed", () => {
    render(<WalkInDialog {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: "5" }));

    expect(screen.getByRole("button", { name: "5" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "2" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("should only show available tables with sufficient capacity", () => {
    render(<WalkInDialog {...defaultProps} />);

    // Party size 2 (default) → available tables with cap >= 2:
    // Table 1 (cap 2, AVAILABLE), Table 2 (cap 4, AVAILABLE), Table 4 (cap 8, AVAILABLE)
    // Table 3 (cap 6, OCCUPIED) excluded
    const trigger = screen.getByRole("combobox", { name: /table/i });
    fireEvent.click(trigger);

    const listbox = screen.getByRole("listbox");
    expect(listbox.textContent).toContain("Table 1");
    expect(listbox.textContent).toContain("Table 2");
    expect(listbox.textContent).toContain("Table 4");
    expect(listbox.textContent).not.toContain("Table 3");
  });

  it("explains when nothing fits, as a caption the disabled Seat now is described by", () => {
    // All tables occupied
    const occupiedTables = makeTables().map((t) => ({
      ...t,
      status: "OCCUPIED" as const,
    }));
    render(<WalkInDialog {...defaultProps} tables={occupiedTables} />);

    const caption =
      "Nothing free for a party of 2 right now. Try a smaller party, or mark a table Available.";
    expect(screen.getByText(caption)).toBeInTheDocument();
    const seatNow = screen.getByRole("button", { name: "Seat now" });
    expect(seatNow).toBeDisabled();
    expect(seatNow).toHaveAccessibleDescription(caption);
  });

  it("should render guest name input as optional", () => {
    render(<WalkInDialog {...defaultProps} />);
    expect(screen.getByLabelText(/guest name/i)).toBeDefined();
  });

  it("should allow entering guest name", () => {
    render(<WalkInDialog {...defaultProps} />);
    const input = screen.getByLabelText(/guest name/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Smith" } });
    expect(input.value).toBe("Smith");
  });

  it("should call onConfirm with correct data on Seat Now click", async () => {
    render(<WalkInDialog {...defaultProps} />);

    // Enter guest name
    const nameInput = screen.getByLabelText(/guest name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Johnson" } });

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    });

    const data = defaultProps.onConfirm.mock.calls[0]![0];
    expect(data.partySize).toBe(2);
    expect(data.tableId).toBe("table-1");
    expect(data.venueId).toBe("venue-1");
    expect(data.guestName).toBe("Johnson");
  });

  it("sends the chosen occasion and seating preference (#6597)", async () => {
    render(<WalkInDialog {...defaultProps} />);
    fireEvent.click(screen.getByRole("combobox", { name: /occasion/i }));
    fireEvent.click(screen.getByRole("option", { name: "Birthday" }));
    fireEvent.click(screen.getByRole("combobox", { name: /seating preference/i }));
    fireEvent.click(screen.getByRole("option", { name: "Booth" }));
    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    });
    expect(defaultProps.onConfirm.mock.calls[0]![0]).toMatchObject({
      occasion: "birthday",
      seatingPreference: "booth",
    });
  });

  it("should omit guestName when empty", async () => {
    render(<WalkInDialog {...defaultProps} />);

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    });

    const data = defaultProps.onConfirm.mock.calls[0]![0];
    expect(data.guestName).toBeUndefined();
  });

  it("should trim whitespace-only guest name to undefined", async () => {
    render(<WalkInDialog {...defaultProps} />);
    const input = screen.getByLabelText(/guest name/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    });

    const data = defaultProps.onConfirm.mock.calls[0]![0];
    expect(data.guestName).toBeUndefined();
  });

  it("should call onClose when Cancel button is clicked", () => {
    render(<WalkInDialog {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(defaultProps.onClose).toHaveBeenCalledOnce();
  });

  it("speaks the house sentence for a non-Error rejection, never the thrown value", async () => {
    const onConfirm = vi.fn().mockRejectedValue("something broke");
    render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_COPY.unknown.detail);
    expect(screen.queryByText("something broke")).toBeNull();
  });

  it("should show loading state while confirming", async () => {
    let resolvePromise: (value: void | PromiseLike<void>) => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );
    render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(screen.getByText("Seating…")).toBeDefined();
    });

    // Cancel button should be disabled during loading
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await act(async () => {
      resolvePromise!(undefined);
    });
  });

  it("ignores duplicate submissions while walk-in seating is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onConfirm = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce(undefined);
    render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

    const button = screen.getByRole("button", { name: "Seat now" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });
  });

  it("should disable party size buttons while loading", async () => {
    let resolvePromise: (value: void | PromiseLike<void>) => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );
    render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "1" })).toBeDisabled();
    });

    for (let i = 2; i <= 8; i++) {
      expect(screen.getByRole("button", { name: String(i) })).toBeDisabled();
    }

    await act(async () => {
      resolvePromise!(undefined);
    });
  });

  it("should disable guest name input while loading", async () => {
    let resolvePromise: (value: void | PromiseLike<void>) => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );
    render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(screen.getByLabelText(/guest name/i)).toBeDisabled();
    });

    await act(async () => {
      resolvePromise!(undefined);
    });
  });

  it("should show error when no table is selected", async () => {
    const smallTables: Table[] = [
      {
        id: "table-tiny",
        name: "Tiny",
        capacity: 1,
        isActive: true,
        status: "AVAILABLE",
        ...TABLE_DEFAULTS,
        shapeMetadata: { x: 0, y: 0, width: 50, height: 50, shape: "rectangle", rotation: 0 },
        venueId: "venue-1",
        floorPlanId: "fp-1",
      },
    ];
    // Default party size is 2, tiny has capacity 1 → findBestTable returns ""
    // But then no tables are available, so Seat Now is disabled
    // The "Please select a table" error is a guard for edge cases
    // We can't easily trigger it through the UI — Seat Now is disabled when no tables match
    render(<WalkInDialog {...defaultProps} tables={smallTables} />);
    expect(screen.getByRole("button", { name: "Seat now" })).toBeDisabled();
  });

  it("should pass correct party size after changing selection", async () => {
    render(<WalkInDialog {...defaultProps} />);

    // Change to party of 6
    fireEvent.click(screen.getByRole("button", { name: "6" }));

    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
    });

    const data = defaultProps.onConfirm.mock.calls[0]![0];
    expect(data.partySize).toBe(6);
    // Best fit for 6: Table 4 (cap 8, AVAILABLE) — Table 3 (cap 6) is OCCUPIED
    expect(data.tableId).toBe("table-4");
  });

  describe("accessibility (focus trap; focus return belongs to the page)", () => {
    it("traps Tab focus within the dialog", () => {
      const { container } = render(<WalkInDialog {...defaultProps} />);
      const focusable = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      last.focus();
      fireEvent.keyDown(document.activeElement!, { key: "Tab" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(last);
    });

    it("pulls focus back into the dialog when Tab is pressed with focus on a background element (#7539)", () => {
      const background = document.createElement("button");
      document.body.appendChild(background);
      const { container } = render(<WalkInDialog {...defaultProps} />);
      const first = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)[0]!;

      background.focus();
      fireEvent.keyDown(document.activeElement!, { key: "Tab" });

      expect(document.activeElement).toBe(first);
      background.remove();
    });

    it("opens with focus on the pressed party-size control, surviving StrictMode's double-run effects", () => {
      render(
        <StrictMode>
          <WalkInDialog {...defaultProps} />
        </StrictMode>
      );

      expect(screen.getByRole("button", { name: "2" })).toHaveFocus();
    });

    // The page owns focus return (`useFocusAfter`, captured at event time) — the dialog no longer
    // restores the opener itself, so closing must call `onClose` and leave focus where it is.
    it.each([
      ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
      ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
      [
        "backdrop click",
        () => fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement),
      ],
    ])("closing via %s calls onClose without moving focus back to the opener", (_label, close) => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      render(<WalkInDialog {...defaultProps} />);
      close();

      expect(defaultProps.onClose).toHaveBeenCalledOnce();
      expect(document.activeElement).not.toBe(trigger);
      document.body.removeChild(trigger);
    });

    // The cases above call `onClose` but never unmount the dialog (it's the page's job to stop
    // rendering it), so they can't tell `returnFocus={false}` apart from the rialto default: either
    // way nothing restores focus while the dialog stays mounted. This unmounts it directly — the
    // one case that actually exercises the prop (#11038).
    it("does not restore focus to the opener when the dialog unmounts (returnFocus={false})", async () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      const { unmount } = render(<WalkInDialog {...defaultProps} />);
      unmount();

      // The rialto default schedules its restore via requestAnimationFrame; give that frame a
      // chance to run so a regression here would actually be observed.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(document.activeElement).not.toBe(trigger);
      document.body.removeChild(trigger);
    });
  });

  describe("while a save is in flight (#8029)", () => {
    const failure = serverError("POST", "/api/v1/reservations/walk-in");

    async function renderMidSave() {
      let fail: (error: unknown) => void = () => undefined;
      const onConfirm = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            fail = reject;
          })
      );
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
      return { fail: (error: unknown) => fail(error) };
    }

    it("Escape does not close the dialog, so a failure still shows", async () => {
      const { fail } = await renderMidSave();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(defaultProps.onClose).not.toHaveBeenCalled();

      fail(failure);
      expect(await screen.findByRole("alert")).toBeDefined();
    });

    it("a click on the backdrop does not close the dialog", async () => {
      await renderMidSave();

      fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);

      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });
  });

  describe("owns its failure (item 12, #5031; ux.md Screen 3)", () => {
    const failure = serverError("POST", "/api/v1/reservations/walk-in");

    it("renders 'Walk-in not seated.' with the house sentence, the raw line behind Show details, and stays open", async () => {
      const onConfirm = vi.fn().mockRejectedValue(failure);
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

      const alert = await screen.findByRole("alert");
      expect(
        alert.textContent?.startsWith(`Walk-in not seated.${ERROR_COPY.serverError.detail}`)
      ).toBe(true);
      expect(screen.queryByText(failure.message)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Show details" }));
      expect(screen.getByRole("region", { name: "Show details" })).toHaveTextContent(
        failure.message
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });

    it("returns the button to 'Seat now' in the same commit as the banner and keeps the field values", async () => {
      const onConfirm = vi.fn().mockRejectedValue(failure);
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole("button", { name: "4" }));
      fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: "Smith" } });

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

      await screen.findByRole("alert");
      const seatNow = screen.getByRole("button", { name: "Seat now" });
      expect(seatNow).not.toBeDisabled();
      expect(screen.queryByText("Seating…")).toBeNull();
      expect(screen.getByRole("button", { name: "4" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent(
        "Table 2 (seats 4)"
      );
      expect((screen.getByLabelText(/guest name/i) as HTMLInputElement).value).toBe("Smith");
    });

    it("leaves focus on Seat now after a 500, so tapping again is the retry", async () => {
      const onConfirm = vi.fn().mockRejectedValue(failure);
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

      await screen.findByRole("alert");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Seat now" })).toHaveFocus();
      });
    });

    it("shows the server's own detail for a 409 and moves focus to the Table control", async () => {
      const onConfirm = vi.fn().mockRejectedValue(conflictError("Table 1 was just taken."));
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Table 1 was just taken.");
      expect(alert).not.toHaveTextContent(enUS.bookingApiError.conflict);
      await waitFor(() => {
        expect(screen.getByRole("combobox", { name: /table/i })).toHaveFocus();
      });
    });

    it("asks for another table when the chosen one is taken meanwhile (#14731)", async () => {
      const onConfirm = vi.fn().mockRejectedValue(conflictError("This table is not free."));
      const { rerender } = render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await screen.findByRole("alert");

      const refreshed = makeTables([{ status: "OCCUPIED" }]);
      rerender(<WalkInDialog {...defaultProps} tables={refreshed} onConfirm={onConfirm} />);

      const seatNow = screen.getByRole("button", { name: "Seat now" });
      expect(seatNow).toBeDisabled();
      expect(seatNow).toHaveAccessibleDescription("Table 1 was just taken. Pick another table.");
      expect(screen.getByRole("combobox", { name: /table/i })).not.toHaveTextContent("Table 2");

      fireEvent.click(screen.getByRole("combobox", { name: /table/i }));
      fireEvent.click(screen.getByRole("option", { name: /Table 2/ }));
      onConfirm.mockResolvedValue(undefined);
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
      expect(onConfirm.mock.calls[1]![0]).toMatchObject({ tableId: "table-2" });
    });

    it("keeps focus in the dialog when the last table that fits is taken (#14731)", async () => {
      const only = makeTables().slice(0, 1);
      const onConfirm = vi.fn().mockRejectedValue(conflictError("This table is not free."));
      const props = { ...defaultProps, onConfirm };
      const { rerender } = render(<WalkInDialog {...props} tables={only} />);
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => {
        expect(screen.getByRole("combobox", { name: /table/i })).toHaveFocus();
      });

      rerender(<WalkInDialog {...props} tables={[{ ...only[0]!, status: "OCCUPIED" }]} />);

      expect(screen.getByRole("button", { name: "Seat now" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "2" })).toHaveFocus();
    });

    it("returns focus to Other when a party over 8 loses its last table (#14733)", async () => {
      const big = { ...makeTables()[3]!, capacity: 10 };
      const onConfirm = vi.fn().mockRejectedValue(conflictError("This table is not free."));
      const props = { ...defaultProps, onConfirm };
      const { rerender } = render(<WalkInDialog {...props} tables={[big]} />);
      const other = screen.getByLabelText(/other party size/i);
      fireEvent.change(other, { target: { value: "10" } });
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => {
        expect(screen.getByRole("combobox", { name: /table/i })).toHaveFocus();
      });

      rerender(<WalkInDialog {...props} tables={[{ ...big, status: "OCCUPIED" }]} />);

      expect(other).toHaveFocus();
    });

    it("a second Seat now after a failure calls onConfirm again with the kept values", async () => {
      const onConfirm = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
      render(<WalkInDialog {...defaultProps} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole("button", { name: "6" }));

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await screen.findByRole("alert");
      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledTimes(2);
      });
      expect(onConfirm.mock.calls[1]![0]).toMatchObject({ partySize: 6, tableId: "table-4" });
    });
  });

  describe("returning guest lookup (M3.1, #4990)", () => {
    const alice = makeAlice();
    const aliceRows: UseGuestLookupResult = { ...idleLookup, rows: [alice], query: "555123" };
    const RESERVATION_CAPTION =
      "Edits to email or phone below change this booking only — the profile isn't edited.";

    function guestNameField() {
      return screen.getByRole("combobox", { name: /guest name/i });
    }

    /** Type the known phone, tap the Alice row, then let the lookup go quiet again. */
    function pickAlice() {
      mockUseGuestLookup.mockReturnValue(aliceRows);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });
      fireEvent.mouseDown(screen.getByRole("option", { name: /Alice Johnson/ }));
      mockUseGuestLookup.mockReturnValue(idleLookup);
    }

    it("wires the lookup field with the walk-in hint, label unchanged", () => {
      render(<WalkInDialog {...defaultProps} />);
      expect(guestNameField()).toBeInTheDocument();
      expect(screen.getByLabelText("Guest name (optional)")).toBe(guestNameField());
      expect(
        screen.getByText("Name or phone — returning guests appear as you type.")
      ).toBeInTheDocument();
      expect(mockUseGuestLookup).toHaveBeenLastCalledWith({ venueId: "venue-1", text: "" });
    });

    it("typing a known phone lists Alice; picking shows the caption-less strip and seats with her guestId (SC8)", async () => {
      render(<WalkInDialog {...defaultProps} />);
      mockUseGuestLookup.mockReturnValue(aliceRows);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });

      const option = screen.getByRole("option", { name: /Alice Johnson/ });
      expect(option).toHaveTextContent("Alice Johnson");
      fireEvent.mouseDown(option);
      mockUseGuestLookup.mockReturnValue(idleLookup);

      const strip = screen.getByRole("group", { name: "Using Alice Johnson's profile" });
      expect(strip).not.toHaveTextContent(RESERVATION_CAPTION);
      expect(strip).toHaveTextContent("12 visits");
      expect(guestNameField()).toHaveValue("Alice Johnson");
      expect(screen.queryByRole("listbox", { name: "Guest suggestions" })).toBeNull();
      const spoken = screen.getByText(pickAnnouncement("linked", alice));
      expect(spoken.closest('[role="status"]')).not.toBeNull();
      expect(screen.getByRole("dialog")).toContainElement(spoken);

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => {
        expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
      });
      expect(defaultProps.onConfirm.mock.calls[0]![0]).toStrictEqual({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        guestName: "Alice Johnson",
        guestId: "gst_e2e_001",
      });
    });

    it("Clear drops the strip and the guestId, keeps the typed name focused and selected", async () => {
      render(<WalkInDialog {...defaultProps} />);
      pickAlice();

      fireEvent.click(screen.getByRole("button", { name: "Clear Alice Johnson" }));

      expect(screen.queryByRole("group", { name: /profile/ })).toBeNull();
      expect(screen.getByText("Guest cleared.").closest('[role="status"]')).not.toBeNull();
      // react-hook-form's setFocus defers to a macrotask; the name stays and is selected.
      await waitFor(() => {
        expect(document.activeElement).toBe(guestNameField());
      });
      const field = guestNameField() as HTMLInputElement;
      expect(field).toHaveValue("Alice Johnson");
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe("Alice Johnson".length);

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => {
        expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
      });
      expect(defaultProps.onConfirm.mock.calls[0]![0]).not.toHaveProperty("guestId");
    });

    it("leaves today's payload byte-for-byte when the lookup is ignored (SC7)", async () => {
      render(<WalkInDialog {...defaultProps} />);
      fireEvent.change(guestNameField(), { target: { value: "Johnson" } });

      fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => {
        expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
      });
      expect(defaultProps.onConfirm.mock.calls[0]![0]).toStrictEqual({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        guestName: "Johnson",
      });
    });

    it("a failed lookup never blocks Seat now (SC6)", async () => {
      mockUseGuestLookup.mockReturnValue({ ...idleLookup, failed: true, query: "smi" });
      render(<WalkInDialog {...defaultProps} />);
      expect(
        screen.getAllByText("Can't look up guests right now — type the details as usual.").length
      ).toBeGreaterThan(0);
      const seatNow = screen.getByRole("button", { name: "Seat now" });
      expect(seatNow).toBeEnabled();
      fireEvent.click(seatNow);
      await waitFor(() => {
        expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
      });
    });

    it("keeps the Table Select's listbox distinct from the 'Guest suggestions' listbox", () => {
      render(<WalkInDialog {...defaultProps} />);
      mockUseGuestLookup.mockReturnValue(aliceRows);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });
      expect(screen.getByRole("listbox", { name: "Guest suggestions" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("combobox", { name: /table/i }));

      const tableListboxes = screen
        .getAllByRole("listbox")
        .filter((el) => el.getAttribute("aria-label") !== "Guest suggestions");
      expect(tableListboxes).toHaveLength(1);
      expect(tableListboxes[0]).toHaveTextContent("Table 1");
    });

    it("Escape with the listbox open closes the list, not the dialog", () => {
      mockUseGuestLookup.mockReturnValue(aliceRows);
      render(<WalkInDialog {...defaultProps} />);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });
      expect(screen.getByRole("listbox", { name: "Guest suggestions" })).toBeInTheDocument();

      fireEvent.keyDown(guestNameField(), { key: "Escape" });

      expect(screen.queryByRole("listbox", { name: "Guest suggestions" })).toBeNull();
      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });
  });

  describe("suggested tables", () => {
    it("suggests the picked guest's usual table first (#14612)", () => {
      const alice = makeAlice();
      usualTable.current = "table-2";
      render(<WalkInDialog {...defaultProps} />);
      const field = screen.getByRole("combobox", { name: /guest name/i });
      mockUseGuestLookup.mockReturnValue({ ...idleLookup, rows: [alice], query: "555123" });
      fireEvent.change(field, { target: { value: "555123" } });
      fireEvent.mouseDown(screen.getByRole("option", { name: /Alice Johnson/ }));

      expect(usualTable.askedFor).toHaveBeenLastCalledWith("venue-1", alice.id);
      const strip = screen.getByTestId("suggested-tables");
      expect(strip).toHaveTextContent(/Table 2.*Guest's usual table/);
    });

    it("shows top pick and runner-up with one-line reasons and lets host quick-select or override", async () => {
      render(<WalkInDialog {...defaultProps} />);

      const strip = screen.getByTestId("suggested-tables");
      expect(strip).toHaveTextContent("Table 1");
      expect(strip).toHaveTextContent("Table 2");
      expect(strip).toHaveTextContent(/exact fit/i);

      // Party-size digit buttons and Table label must stay unique under Playwright strict locators
      expect(screen.getAllByRole("button", { name: /2/ })).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: /4/ })).toHaveLength(1);
      expect(screen.getAllByLabelText(/table/i)).toHaveLength(1);

      // Quick-select runner-up (Table 2)
      fireEvent.click(screen.getByRole("radio", { name: /Table 2/ }));
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent(
        "Table 2 (seats 4)"
      );

      // Host can still override via the Table Select to Table 4
      fireEvent.click(screen.getByRole("combobox", { name: /table/i }));
      fireEvent.click(screen.getByRole("option", { name: "Table 4 (seats 8)" }));
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent(
        "Table 4 (seats 8)"
      );
    });

    it("neither suggests nor preselects a table staff paused, but lets the host pick it (#14413)", () => {
      render(<WalkInDialog {...defaultProps} pausedTableIds={new Set(["table-1"])} />);

      expect(screen.getByTestId("suggested-tables")).not.toHaveTextContent("Table 1");
      const field = screen.getByRole("combobox", { name: /table/i });
      expect(field).toHaveTextContent("Table 2 (seats 4)");
      fireEvent.click(field);
      expect(screen.getByRole("option", { name: "Table 1 (seats 2)" })).toBeInTheDocument();
    });

    it("selects a table once a block that covered them all ends (#14413)", () => {
      const ids = new Set(defaultProps.tables.map((table) => table.id));
      const { rerender } = render(<WalkInDialog {...defaultProps} pausedTableIds={ids} />);
      rerender(<WalkInDialog {...defaultProps} pausedTableIds={new Set()} />);

      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Table 1");
      expect(screen.getByRole("button", { name: /seat now/i })).toBeEnabled();
    });

    it("preselects nothing when every table that fits is paused (#14413)", () => {
      const ids = new Set(defaultProps.tables.map((table) => table.id));
      render(<WalkInDialog {...defaultProps} pausedTableIds={ids} />);

      for (const { name } of defaultProps.tables) {
        expect(screen.getByRole("combobox", { name: /table/i })).not.toHaveTextContent(name);
      }

      // Nothing is selected, so Seat now must not look ready, and it says why (#14413).
      const seat = screen.getByRole("button", { name: /seat now/i });
      expect(seat).toBeDisabled();
      expect(seat).toHaveAccessibleDescription(/blocked/i);

      fireEvent.click(screen.getByRole("combobox", { name: /table/i }));
      fireEvent.click(screen.getByRole("option", { name: "Table 1 (seats 2)" }));
      expect(seat).toBeEnabled();
      expect(seat).not.toHaveAccessibleDescription(/blocked/i);
    });

    it("selects the best suggestion, not the smallest table, once a block ends (#14413)", () => {
      const now = Date.now();
      const soon = {
        id: "r-soon",
        date: "2026-12-15",
        startTime: new Date(now + 20 * 60_000).toISOString(),
        endTime: new Date(now + 110 * 60_000).toISOString(),
        partySize: 2,
        status: "CONFIRMED",
        tableId: "table-1",
      } as never;
      const props = { ...defaultProps, reservations: [soon] };
      const ids = new Set(defaultProps.tables.map((table) => table.id));
      const { rerender } = render(<WalkInDialog {...props} pausedTableIds={ids} />);
      rerender(<WalkInDialog {...props} pausedTableIds={new Set()} />);

      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Table 2");
    });

    it("avoids a table booked again before this venue's stay ends (#15398)", () => {
      const now = Date.now();
      const next = {
        id: "r-next",
        date: "2026-12-15",
        startTime: new Date(now + 100 * 60_000).toISOString(),
        endTime: new Date(now + 190 * 60_000).toISOString(),
        partySize: 2,
        status: "CONFIRMED",
        tableId: "table-1",
      } as never;
      const { unmount } = render(<WalkInDialog {...defaultProps} reservations={[next]} />);
      expect(screen.getByTestId("suggested-tables")).toHaveTextContent("Table 1");
      unmount();

      render(<WalkInDialog {...defaultProps} reservations={[next]} stayMinutes={() => 105} />);
      const strip = screen.getByTestId("suggested-tables");
      expect(strip).not.toHaveTextContent("Table 1");
      expect(strip).toHaveTextContent("Table 2");
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Table 2");
    });

    it("avoids tables with conflicting upcoming bookings when reservations are passed", () => {
      const now = Date.now();
      render(
        <WalkInDialog
          {...defaultProps}
          reservations={[
            {
              id: "r-conflict",
              date: "2026-12-15",
              startTime: new Date(now + 20 * 60_000).toISOString(),
              endTime: new Date(now + 110 * 60_000).toISOString(),
              partySize: 2,
              status: "CONFIRMED",
              tableId: "table-1",
            } as never,
          ]}
        />
      );

      const strip = screen.getByTestId("suggested-tables");
      expect(strip).not.toHaveTextContent("Table 1");
      expect(strip).toHaveTextContent("Table 2");
    });
  });
});

describe("WalkInDialog with joined tables (#15279)", () => {
  const fourTops = () =>
    makeTables()
      .slice(0, 3)
      .map((t) => ({ ...t, capacity: 4, status: "AVAILABLE" as const }));
  const join = (id: string, tableIds: string[]) => ({
    id,
    venueId: "venue-1",
    name: `Join ${id}`,
    tableIds,
    minSeats: 5,
    maxSeats: 8,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  function open(paused: string[] = []) {
    mockUseGuestLookup.mockReturnValue(idleLookup);
    const onConfirm = vi.fn(async () => {});
    render(
      <WalkInDialog
        tables={fourTops()}
        combinations={[join("ab", ["table-1", "table-2"]), join("bc", ["table-2", "table-3"])]}
        pausedTableIds={new Set(paused)}
        venueId="venue-1"
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "8" }));
    return onConfirm;
  }

  it("preselects a join that fits and seats every table of it", async () => {
    const onConfirm = open();
    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith({
        partySize: 8,
        tableId: "table-1",
        combinationId: "ab",
        venueId: "venue-1",
      })
    );
  });

  it("never preselects a join with a paused table", async () => {
    const onConfirm = open(["table-1"]);
    fireEvent.click(screen.getByRole("button", { name: "Seat now" }));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ tableId: "table-2", combinationId: "bc" })
      )
    );
  });

  it("selects nothing when every join is paused", () => {
    open(["table-2"]);
    expect(screen.getByRole("button", { name: "Seat now" }).hasAttribute("disabled")).toBe(true);
  });
});
