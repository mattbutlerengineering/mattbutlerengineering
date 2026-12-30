import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Reservation, TimeUpgradeChangeSummary } from "@mbe/types";
import enUS from "../../i18n/catalogs/en-US.json";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { TimeUpgradeNoticesAlert } from "./TimeUpgradeNoticesAlert.js";

const h = vi.hoisted(() => ({
  changesQuery: vi.fn(),
  acknowledge: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useToast: () => ({ toast: h.toast }),
}));

vi.mock("../../hooks/useTimeUpgrades.js", () => ({
  useVenueTimeUpgradeChanges: h.changesQuery,
  useAcknowledgeTimeUpgradeFollowUp: () => ({
    mutateAsync: h.acknowledge,
    isPending: false,
  }),
}));

vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    timeZone: "America/New_York",
    formatTime: (iso: string) => (iso.includes("22:00") ? "6:00 PM" : "7:00 PM"),
  }),
}));

function makeChange(overrides: Partial<TimeUpgradeChangeSummary> = {}): TimeUpgradeChangeSummary {
  return {
    authorizationId: "auth-1",
    reservationId: "res-1",
    serviceDate: "2026-07-10",
    status: "CONSUMED",
    originalStartTime: "2026-07-10T23:00:00.000Z",
    originalEndTime: "2026-07-11T00:30:00.000Z",
    currentStartTime: "2026-07-10T22:00:00.000Z",
    currentEndTime: "2026-07-10T23:30:00.000Z",
    targetStartTime: "2026-07-10T22:00:00.000Z",
    targetEndTime: "2026-07-10T23:30:00.000Z",
    targetLocalTime: "18:00",
    ianaTimezone: "America/New_York",
    partySize: 4,
    durationMinutes: 90,
    originalTableId: "t1",
    currentTableId: "t2",
    reservationStatus: "CONFIRMED",
    reason: "time_upgrade_moved",
    detailReason: null,
    changedAt: "2026-07-10T16:00:00.000Z",
    consistent: true,
    notification: {
      status: "FAILED",
      attempts: 3,
      lastError: "email provider timed out after 15000ms",
      sentAt: null,
      updatedAt: "2026-07-10T16:05:00.000Z",
    },
    ...overrides,
  };
}

describe("TimeUpgradeNoticesAlert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.acknowledge.mockResolvedValue(makeChange());
  });

  it("renders nothing when there are no unresolved failed or pending notices", () => {
    h.changesQuery.mockReturnValue({
      data: [
        makeChange({
          authorizationId: "sent-1",
          notification: {
            status: "SENT",
            attempts: 1,
            lastError: null,
            sentAt: "2026-07-10T16:01:00.000Z",
            updatedAt: "2026-07-10T16:01:00.000Z",
          },
        }),
        makeChange({
          authorizationId: "ack-1",
          notification: {
            status: "FAILED",
            attempts: 3,
            lastError: "timeout",
            sentAt: null,
            updatedAt: "2026-07-10T16:05:00.000Z",
            manualFollowUpAt: "2026-07-10T16:10:00.000Z",
          },
        }),
        makeChange({
          authorizationId: "cancelled-1",
          notification: {
            status: "CANCELLED",
            attempts: 0,
            lastError: "suppressed:reservation_cancelled",
            sentAt: null,
            updatedAt: "2026-07-10T16:02:00.000Z",
          },
        }),
      ],
    });

    const { container } = render(<TimeUpgradeNoticesAlert venueId="v1" date="2026-07-10" />);
    expect(container.firstChild).toBeNull();
  });

  it("surfaces unresolved failed move notices with old/new times, error detail, and manual follow-up", async () => {
    const user = userEvent.setup();
    h.changesQuery.mockReturnValue({ data: [makeChange()] });

    render(<TimeUpgradeNoticesAlert venueId="v1" date="2026-07-10" />);

    expect(screen.getByTestId("host-stand-time-upgrade-notices")).toBeTruthy();
    expect(screen.getByText("1 moved reservation notice failed")).toBeTruthy();
    expect(screen.getByText("7:00 PM -> 6:00 PM")).toBeTruthy();
    expect(screen.getByText("4 in party")).toBeTruthy();
    expect(screen.getByText("Notice failed")).toBeTruthy();
    expect(
      screen.getByText("Delivery failed after 3 attempts (email provider timed out after 15000ms).")
    ).toBeTruthy();

    await user.click(screen.getByTestId("follow-up-auth-1"));
    await waitFor(() => {
      expect(h.acknowledge).toHaveBeenCalledWith({
        venueId: "v1",
        authorizationId: "auth-1",
      });
    });
    expect(h.toast).toHaveBeenCalledWith({
      title: "Manual follow-up recorded",
      variant: "success",
    });
  });

  describe("who to contact (#15087)", () => {
    const booking = (overrides: Partial<Reservation>) =>
      ({
        id: "res-1",
        guestName: "Dana Reyes",
        guestPhone: null,
        guestEmail: null,
        ...overrides,
      }) as Reservation;

    it("names the guest, with a phone number to tap or else their email", () => {
      h.changesQuery.mockReturnValue({
        data: [makeChange(), makeChange({ authorizationId: "auth-2", reservationId: "res-2" })],
      });
      render(
        <TimeUpgradeNoticesAlert
          venueId="v1"
          date="2026-07-10"
          reservations={[
            booking({ guestPhone: "+12125550142", guestEmail: "dana@example.com" }),
            booking({ id: "res-2", guestName: "Ana Ruiz", guestEmail: "ana@example.com" }),
          ]}
        />
      );

      expect(screen.getByText("2 moved reservation notices failed")).toBeInTheDocument();
      const [dana, ana] = screen.getAllByRole("listitem");
      expect(within(dana!).getByText("Dana Reyes")).toBeInTheDocument();
      expect(within(dana!).getByRole("link", { name: "+12125550142" })).toHaveAttribute(
        "href",
        "tel:+12125550142"
      );
      expect(within(ana!).getByText("Ana Ruiz")).toBeInTheDocument();
      expect(within(ana!).getByRole("link", { name: "ana@example.com" })).toHaveAttribute(
        "href",
        "mailto:ana@example.com"
      );
      expect(
        screen.getByRole("button", {
          name: "Mark manual follow-up complete for Dana Reyes, moved from 7:00 PM to 6:00 PM",
        })
      ).toBeInTheDocument();
    });

    it.each(["CANCELLED", "COMPLETED", "NO_SHOW"])("drops a booking that is %s", (status) => {
      h.changesQuery.mockReturnValue({ data: [makeChange({ reservationStatus: status })] });
      render(<TimeUpgradeNoticesAlert venueId="v1" date="2026-07-10" />);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it.each<[string, Partial<Reservation>]>([
      ["is at their table", { seatedTableIds: ["t2"] }],
      ["has just left, while the table can still be un-cleared", { leftTableIds: ["t2"] }],
      ["has cancelled since the list was read", { status: "CANCELLED" }],
    ])("drops a guest who %s", (_, overrides) => {
      h.changesQuery.mockReturnValue({ data: [makeChange()] });
      render(
        <TimeUpgradeNoticesAlert
          venueId="v1"
          date="2026-07-10"
          reservations={[booking({ status: "CONFIRMED", ...overrides })]}
        />
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("surfaces pending notices when none have failed", () => {
    h.changesQuery.mockReturnValue({
      data: [
        makeChange({
          notification: {
            status: "PENDING",
            attempts: 0,
            lastError: null,
            sentAt: null,
            updatedAt: "2026-07-10T16:01:00.000Z",
          },
        }),
      ],
    });

    render(<TimeUpgradeNoticesAlert venueId="v1" date="2026-07-10" />);
    expect(screen.getByText("1 moved reservation notice still sending")).toBeTruthy();
    expect(screen.getByText("Notice pending")).toBeTruthy();
  });

  it("keeps es-MX and fr-CA hostStand translations distinct from en-US", () => {
    const enKeys = enUS.timeUpgrades.hostStand;
    const esKeys = esMX.timeUpgrades.hostStand;
    const frKeys = frCA.timeUpgrades.hostStand;

    for (const key of Object.keys(enKeys) as Array<keyof typeof enKeys>) {
      expect(esKeys[key]).toBeTruthy();
      expect(frKeys[key]).toBeTruthy();
      expect(esKeys[key]).not.toBe(enKeys[key]);
      expect(frKeys[key]).not.toBe(enKeys[key]);
    }
  });
});
