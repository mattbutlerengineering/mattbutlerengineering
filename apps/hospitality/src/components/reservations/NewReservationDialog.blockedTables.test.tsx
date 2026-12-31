import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NewReservationDialog } from "./NewReservationDialog.js";
import type { AvailabilityBlock, Table } from "@mbe/types";
import { DINNER_CONFIG } from "../../utils/dinner-config.fixture.js";

vi.mock("../../hooks/useReservations.js", () => ({ useReservations: () => ({ data: [] }) }));
vi.mock("../../hooks/useGuestUsualTable.js", () => ({ useGuestUsualTable: () => null }));
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null, signInSilent: vi.fn() }),
}));

vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: {
      ianaTimezone: "America/Los_Angeles",
      currencyCode: "USD",
      settings: { durationRules: [{ minPartySize: 1, maxPartySize: 2, durationMinutes: 75 }] },
    },
  }),
}));
vi.mock("../../hooks/useStaffBookingCheck.js", () => ({
  useStaffBookingCheck: () => ({ phase: "idle", verdict: null }),
}));
vi.mock("../../hooks/useOpenTimes.js", () => ({
  useOpenTimes: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock("../../hooks/useGuestLookup.js", () => ({
  useGuestLookup: () => ({ rows: [], hasMore: false, isLoading: false, failed: false, query: "" }),
}));

const SERVICE_DATE = "2026-04-10";
const blockRule = (startsOn: string): AvailabilityBlock => ({
  id: "r-block",
  targetKind: "table",
  tableIds: ["t2"],
  startsOn,
  endsOn: startsOn,
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 0, to: 2880 },
  source: "tonight",
});

const mockTonight = vi.fn();
vi.mock("../../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => mockTonight(),
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

function makeTable(id: string): Table {
  return {
    id,
    name: `Table ${id}`,
    tableNumber: id,
    capacity: 2,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-01-15T00:00:00Z",
    updatedAt: "2026-01-15T00:00:00Z",
  };
}

const props = {
  tables: [makeTable("t1"), makeTable("t2")],
  venueId: "venue-1",
  defaultDate: SERVICE_DATE,
  onConfirm: vi.fn().mockResolvedValue(undefined),
  onClose: vi.fn(),
};

function tonightWith(serviceDate: string, block: AvailabilityBlock) {
  return {
    serviceDate,
    config: { ...DINNER_CONFIG, availabilityBlocks: [block] },
    blocks: [block],
    waitlistClosed: false,
  };
}

function openPickerAt(time: string) {
  fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: time } });
  fireEvent.click(screen.getByRole("combobox", { name: /table/i }));
}

describe("NewReservationDialog blocked tables (ux.md F8)", () => {
  beforeEach(() => {
    mockTonight.mockReturnValue(tonightWith(SERVICE_DATE, blockRule(SERVICE_DATE)));
  });

  it("renders a blocked table disabled with the reason in its name, and the others selectable", () => {
    render(<NewReservationDialog {...props} />);
    openPickerAt("19:00");

    const blocked = screen.getByRole("option", { name: /Table t2.*Blocked at this time/ });
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    const open = screen.getByRole("option", { name: /Table t1/ });
    expect(open).not.toHaveAttribute("aria-disabled", "true");
    expect(open).not.toHaveTextContent("Blocked at this time");
  });

  it("blocks an after-midnight time that still belongs to tonight's service", () => {
    render(<NewReservationDialog {...props} />);
    openPickerAt("00:30");

    expect(
      screen.getByRole("option", { name: /Table t2.*Blocked at this time/ })
    ).toBeInTheDocument();
  });

  it("does not block an evening time on the next date, which is the next service day", () => {
    mockTonight.mockReturnValue(tonightWith("2026-04-09", blockRule("2026-04-09")));
    render(<NewReservationDialog {...props} />);
    openPickerAt("19:00");

    expect(screen.queryByText(/Blocked at this time/)).not.toBeInTheDocument();
  });

  it("blocks a table closed for the later date being booked (#14415)", () => {
    mockTonight.mockReturnValue(
      tonightWith(SERVICE_DATE, { ...blockRule("2026-04-12"), source: "manual" })
    );
    render(<NewReservationDialog {...props} defaultDate="2026-04-12" />);
    openPickerAt("19:00");

    expect(screen.getByRole("option", { name: /Table t2.*Blocked at this time/ })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByTestId("suggested-tables")).not.toHaveTextContent("Table t2");
  });

  it.each([
    ["starts partway through the booking", 1200, true],
    ["starts as the booking ends", 1215, false],
  ])("marks a table whose closure %s: from minute %i, %s", (_name, from, isBlocked) => {
    mockTonight.mockReturnValue(
      tonightWith(SERVICE_DATE, {
        ...blockRule(SERVICE_DATE),
        window: { version: 1, from, to: 1380 },
      })
    );
    render(<NewReservationDialog {...props} />);
    openPickerAt("19:00"); // 75 minutes for two, so until minute 1215

    expect(screen.queryAllByText(/Blocked at this time/)).toHaveLength(isBlocked ? 1 : 0);
  });

  it.each([
    ["the venue's turn time", undefined, "2026-04-11T03:15:00.000Z"],
    [
      "the service's own turn time",
      [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 120 }],
      "2026-04-11T04:00:00.000Z",
    ],
  ])("books a party for %s (#14816)", async (_name, durationRules, endTime) => {
    const weeklyScheduleServices = DINNER_CONFIG.weeklyScheduleServices.map((row) => ({
      ...row,
      ...(durationRules ? { rules: { version: 1 as const, durationRules } } : {}),
    }));
    mockTonight.mockReturnValue({
      ...tonightWith(SERVICE_DATE, blockRule("2026-05-01")),
      config: { ...DINNER_CONFIG, weeklyScheduleServices },
    });
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<NewReservationDialog {...props} onConfirm={onConfirm} />);
    fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: "Smith" } });
    fireEvent.change(screen.getByLabelText(/guest email/i), {
      target: { value: "smith@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: "19:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Reservation" }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ startTime: "2026-04-11T02:00:00.000Z", endTime })
      )
    );
  });

  it("blocks nothing on another date", () => {
    render(<NewReservationDialog {...props} defaultDate="2026-04-12" />);
    openPickerAt("19:00");

    expect(screen.queryByText(/Blocked at this time/)).not.toBeInTheDocument();
  });

  it("disables Create while the selected table is blocked", () => {
    render(<NewReservationDialog {...props} tables={[makeTable("t2")]} />);
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: "19:00" } });

    expect(screen.getByRole("button", { name: "Create Reservation" })).toBeDisabled();
  });
});
