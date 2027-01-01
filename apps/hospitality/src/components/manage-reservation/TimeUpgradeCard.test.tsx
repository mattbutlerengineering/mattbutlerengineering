import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { ApiClientError } from "@mbe/api-client";
import type {
  ManagedTimeUpgradeSummary,
  ReservationTimeUpgradeAuthorization,
  TimeUpgradeEligibility,
} from "@mbe/types";
import enUS from "../../i18n/catalogs/en-US.json";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { TimeUpgradeCard, type TimeUpgradeCardProps } from "./TimeUpgradeCard.js";

const mockApi = vi.hoisted(() => ({
  manageReservation: vi.fn(),
  createManagedTimeUpgrade: vi.fn(),
  getManagedTimeUpgrade: vi.fn(),
  revokeManagedTimeUpgrade: vi.fn(),
}));

vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({ reservations: mockApi }),
}));

const BASE_NOW = new Date("2026-07-10T18:00:00.000Z"); // 2:00 PM EDT

const BASE_RESERVATION: TimeUpgradeCardProps["reservation"] = {
  id: "res_1234",
  date: "2026-07-10",
  startTime: "2026-07-10T23:30:00.000Z", // 7:30 PM EDT
  endTime: "2026-07-11T01:00:00.000Z", // 9:00 PM EDT
  partySize: 4,
  status: "CONFIRMED",
};

const ELIGIBLE: TimeUpgradeEligibility = {
  eligible: true,
  cutoffAt: "2026-07-10T21:30:00.000Z", // 5:30 PM EDT
  notificationChannels: ["email", "sms"],
};

const ACTIVE_SUMMARY: ManagedTimeUpgradeSummary = {
  status: "active",
  originalStartTime: "2026-07-10T23:30:00.000Z",
  originalEndTime: "2026-07-11T01:00:00.000Z",
  targetStartTime: "2026-07-10T22:30:00.000Z", // 6:30 PM EDT
  targetEndTime: "2026-07-11T00:00:00.000Z",
  targetLocalTime: "18:30",
  ianaTimezone: "America/New_York",
  changedAt: "2026-07-10T18:05:00.000Z",
};

const ACTIVE_AUTH: ReservationTimeUpgradeAuthorization = {
  id: "rtua_1",
  venueId: "ven_1",
  reservationId: "res_1234",
  status: "ACTIVE",
  explicitOptIn: true,
  serviceDate: "2026-07-10",
  originalStartTime: "2026-07-10T23:30:00.000Z",
  originalEndTime: "2026-07-11T01:00:00.000Z",
  targetStartTime: "2026-07-10T22:30:00.000Z",
  targetEndTime: "2026-07-11T00:00:00.000Z",
  targetLocalTime: "18:30",
  ianaTimezone: "America/New_York",
  partySize: 4,
  durationMinutes: 90,
  version: 2,
  authorizedAt: "2026-07-10T18:05:00.000Z",
  expiresAt: "2026-07-10T21:30:00.000Z",
  withdrawnAt: null,
  withdrawalReason: null,
  expiredAt: null,
  expiredReason: null,
  consumedAt: null,
  createdAt: "2026-07-10T18:05:00.000Z",
  updatedAt: "2026-07-10T18:05:00.000Z",
};

function renderWithLocale(props: TimeUpgradeCardProps, locale = "en-US") {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng: locale,
    fallbackLng: "en-US",
    resources: {
      "en-US": { translation: enUS },
      "es-MX": { translation: esMX },
      "fr-CA": { translation: frCA },
    },
    interpolation: { escapeValue: false },
  });
  return render(<TimeUpgradeCard {...props} />, {
    wrapper: ({ children }) => <I18nextProvider i18n={instance}>{children}</I18nextProvider>,
  });
}

function problemError(status: number, detail: string, code: string) {
  return new ApiClientError({
    type: "about:blank",
    title: status === 409 ? "Conflict" : "Error",
    status,
    detail,
    code,
  } as ConstructorParameters<typeof ApiClientError>[0]);
}

describe("TimeUpgradeCard (#13120)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders nothing when ineligible and no prior summary exists", () => {
    const { container } = renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: null,
      eligibility: {
        eligible: false,
        reason: "TIME_UPGRADES_DISABLED",
        notificationChannels: [],
      },
      now: BASE_NOW,
    });
    expect(container.firstChild).toBeNull();
    expect(mockApi.getManagedTimeUpgrade).not.toHaveBeenCalled();
  });

  it("renders an UNCHECKED opt-in with terms, cutoff, notifications, and requires explicit check + target", async () => {
    mockApi.createManagedTimeUpgrade.mockResolvedValueOnce(ACTIVE_AUTH);
    const onRefresh = vi.fn().mockResolvedValue(undefined);

    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: null,
      eligibility: ELIGIBLE,
      preferredTime: "18:30",
      onRefresh,
      now: BASE_NOW,
    });

    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    // Terms, automatic effect, cutoff, and notification channels are disclosed before opt-in.
    expect(screen.getAllByText(/7:30 PM/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/5:30 PM/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Email and text message \(SMS\)/)).toBeInTheDocument();
    expect(screen.getByText(/One automatic move only/)).toBeInTheDocument();

    const saveButton = screen.getByRole("button", { name: "Save time-upgrade request" });
    expect(saveButton).toBeDisabled();

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockApi.createManagedTimeUpgrade).toHaveBeenCalledTimes(1);
    });
    expect(mockApi.createManagedTimeUpgrade).toHaveBeenCalledWith(
      "tok-1",
      expect.objectContaining({
        explicitOptIn: true,
        serviceDate: "2026-07-10",
        originalStartTime: "2026-07-10T23:30:00.000Z",
        targetStartTime: "2026-07-10T22:30:00.000Z",
        targetLocalTime: "18:30",
        partySize: 4,
        durationMinutes: 90,
        expiresAt: "2026-07-10T21:30:00.000Z",
      })
    );
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("allows declining without calling the API", () => {
    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: null,
      eligibility: ELIGIBLE,
      preferredTime: "18:30",
      showDecline: true,
      now: BASE_NOW,
    });

    fireEvent.click(screen.getByRole("button", { name: "No thanks" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(mockApi.createManagedTimeUpgrade).not.toHaveBeenCalled();
  });

  it("shows inline error on enroll failure and leaves opt-in form recoverable", async () => {
    mockApi.createManagedTimeUpgrade.mockRejectedValueOnce(new Error("Network down"));

    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: null,
      eligibility: ELIGIBLE,
      preferredTime: "18:30",
      now: BASE_NOW,
    });

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save time-upgrade request" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /could not save your time-upgrade request/i
      );
    });
  });

  it("renders active state and withdraws using authorization id and expectedVersion", async () => {
    mockApi.getManagedTimeUpgrade.mockResolvedValueOnce({
      active: ACTIVE_AUTH,
      history: [ACTIVE_AUTH],
    });
    mockApi.revokeManagedTimeUpgrade.mockResolvedValueOnce({
      ...ACTIVE_AUTH,
      status: "WITHDRAWN",
      withdrawnAt: "2026-07-10T18:10:00.000Z",
      version: 3,
    });
    const onRefresh = vi.fn().mockResolvedValue(undefined);

    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: ACTIVE_SUMMARY,
      eligibility: ELIGIBLE,
      onRefresh,
      now: BASE_NOW,
    });

    await waitFor(() => {
      expect(mockApi.getManagedTimeUpgrade).toHaveBeenCalledWith("tok-1");
    });

    expect(screen.getByTestId("time-upgrade-status-badge")).toHaveTextContent("Active");
    expect(screen.getAllByText(/6:30 PM/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
    goAhead("Withdraw request");

    // Wait for the badge, the outcome of the whole handler (revoke, then the
    // local state update, then onRefresh), not just the revoke call: the mock
    // records that call synchronously, before it resolves, so a waitFor keyed
    // on it alone can pass before the badge or onRefresh actually update (#13942).
    await waitFor(() => {
      expect(screen.getByTestId("time-upgrade-status-badge")).toHaveTextContent("Withdrawn");
    });
    expect(mockApi.revokeManagedTimeUpgrade).toHaveBeenCalledWith("tok-1", "rtua_1", {
      expectedVersion: 2,
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes authoritative state and explains clearly on 409 already-consumed move race", async () => {
    mockApi.getManagedTimeUpgrade
      .mockResolvedValueOnce({ active: ACTIVE_AUTH, history: [ACTIVE_AUTH] })
      .mockResolvedValueOnce({ active: null, history: [{ ...ACTIVE_AUTH, status: "CONSUMED" }] });
    mockApi.revokeManagedTimeUpgrade.mockRejectedValueOnce(
      problemError(
        409,
        "This authorization has already been consumed",
        "TIME_UPGRADE_ALREADY_CONSUMED"
      )
    );
    const onRefresh = vi.fn().mockResolvedValue(undefined);

    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: ACTIVE_SUMMARY,
      eligibility: ELIGIBLE,
      onRefresh,
      now: BASE_NOW,
    });

    await waitFor(() => {
      expect(mockApi.getManagedTimeUpgrade).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
    goAhead("Withdraw request");

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/already moved to the earlier time/i);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders withdrawn state and lets eligible guests opt back in unchecked", () => {
    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: { ...ACTIVE_SUMMARY, status: "withdrawn" },
      eligibility: ELIGIBLE,
      preferredTime: "18:30",
      now: BASE_NOW,
    });

    expect(screen.getByTestId("time-upgrade-status-badge")).toHaveTextContent("Withdrawn");
    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it("names the time just asked for, not the one of the withdrawn request (#14860)", async () => {
    mockApi.createManagedTimeUpgrade.mockResolvedValueOnce(ACTIVE_AUTH);

    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      // As loaded before asking again; the refresh after it has not brought anything newer.
      summary: {
        ...ACTIVE_SUMMARY,
        status: "withdrawn",
        targetStartTime: "2026-07-10T22:00:00.000Z",
        targetLocalTime: "18:00",
      },
      eligibility: ELIGIBLE,
      preferredTime: "18:30",
      now: BASE_NOW,
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save time-upgrade request" }));

    expect(await screen.findByRole("button", { name: "Withdraw request" })).toBeInTheDocument();
    expect(screen.getAllByText(/6:30 PM/).length).toBeGreaterThan(1);
    expect(screen.queryByText(/6:00 PM/)).toBeNull();
  });

  it("renders expired state with NO withdraw button and NO enroll form", () => {
    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: { ...ACTIVE_SUMMARY, status: "expired" },
      eligibility: {
        eligible: false,
        reason: "CUTOFF_PASSED",
        cutoffAt: "2026-07-10T21:30:00.000Z",
        notificationChannels: ["email"],
      },
      now: new Date("2026-07-10T22:00:00.000Z"),
    });

    expect(screen.getByTestId("time-upgrade-status-badge")).toHaveTextContent("Expired");
    expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  describe("after the guest changes the booking's time", () => {
    const moved = {
      ...BASE_RESERVATION,
      startTime: "2026-07-10T22:00:00.000Z", // 6:00 PM EDT
      endTime: "2026-07-10T23:30:00.000Z",
    };
    const ended: ManagedTimeUpgradeSummary = { ...ACTIVE_SUMMARY, status: "expired" };

    it("says nothing about the time the booking used to have", () => {
      renderWithLocale({
        token: "tok-1",
        reservation: moved,
        ianaTimezone: "America/New_York",
        summary: ended,
        eligibility: ELIGIBLE,
        now: BASE_NOW,
      });

      expect(screen.queryByText(/7:30/)).toBeNull();
      expect(screen.queryByTestId("time-upgrade-status-badge")).toBeNull();
    });

    it("does not credit the time upgrade for a change the guest made after it", () => {
      renderWithLocale({
        token: "tok-1",
        reservation: moved,
        ianaTimezone: "America/New_York",
        summary: { ...ACTIVE_SUMMARY, status: "moved" },
        eligibility: null,
        now: BASE_NOW,
      });

      expect(screen.queryByTestId("manage-time-upgrade-notice")).toBeNull();
    });

    it("offers an earlier time again when the upgrade no longer describes the booking (#14933)", () => {
      renderWithLocale({
        token: "tok-1",
        reservation: moved,
        ianaTimezone: "America/New_York",
        summary: { ...ACTIVE_SUMMARY, status: "moved" },
        eligibility: { ...ELIGIBLE, cutoffAt: "2026-07-10T20:00:00.000Z" },
        now: BASE_NOW,
      });

      expect(screen.queryByTestId("manage-time-upgrade-notice")).toBeNull();
      expect(screen.getByRole("checkbox")).not.toBeChecked();
    });

    it("drops an opt-in made earlier in the same visit", async () => {
      mockApi.createManagedTimeUpgrade.mockResolvedValueOnce(ACTIVE_AUTH);
      const props = {
        token: "tok-1",
        ianaTimezone: "America/New_York",
        eligibility: ELIGIBLE,
        preferredTime: "18:30",
        now: BASE_NOW,
      };
      const { rerender } = renderWithLocale({ ...props, reservation: BASE_RESERVATION });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Save time-upgrade request" }));
      expect(await screen.findByRole("button", { name: /withdraw/i })).toBeInTheDocument();

      rerender(<TimeUpgradeCard {...props} reservation={moved} summary={ended} />);

      expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull();
      expect(screen.queryByText(/7:30/)).toBeNull();
    });
  });

  it("treats an active summary past cutoffAt as expired with NO withdraw button", () => {
    renderWithLocale({
      token: "tok-1",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      summary: ACTIVE_SUMMARY,
      eligibility: {
        eligible: false,
        reason: "CUTOFF_PASSED",
        cutoffAt: "2026-07-10T21:30:00.000Z",
        notificationChannels: ["email"],
      },
      now: new Date("2026-07-10T22:00:00.000Z"),
    });

    expect(screen.getByTestId("time-upgrade-status-badge")).toHaveTextContent("Expired");
    expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull();
  });

  it("renders moved state with data-testid manage-time-upgrade-notice", () => {
    renderWithLocale({
      token: "tok-1",
      reservation: { ...BASE_RESERVATION, startTime: "2026-07-10T22:30:00.000Z" },
      ianaTimezone: "America/New_York",
      summary: { ...ACTIVE_SUMMARY, status: "moved" },
      eligibility: null,
      now: BASE_NOW,
    });

    const notice = screen.getByTestId("manage-time-upgrade-notice");
    expect(notice).toHaveTextContent("Moved");
    expect(notice).toHaveTextContent("7:30 PM");
    expect(notice).toHaveTextContent("6:30 PM");
  });

  it("renders localized es-MX and fr-CA labels", () => {
    const es = renderWithLocale(
      {
        token: "tok-1",
        reservation: BASE_RESERVATION,
        ianaTimezone: "America/New_York",
        summary: null,
        eligibility: ELIGIBLE,
        preferredTime: "18:30",
        now: BASE_NOW,
      },
      "es-MX"
    );
    expect(screen.getByText("Solicitar una mesa más temprano")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar solicitud de horario" })).toBeDisabled();
    es.unmount();

    renderWithLocale(
      {
        token: "tok-1",
        reservation: BASE_RESERVATION,
        ianaTimezone: "America/New_York",
        summary: null,
        eligibility: ELIGIBLE,
        preferredTime: "18:30",
        now: BASE_NOW,
      },
      "fr-CA"
    );
    expect(screen.getByText("Demander une table plus tôt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer la demande" })).toBeDisabled();
  });

  it("fetches manageReservation when fetchOnMount is enabled and hides when ineligible", async () => {
    mockApi.manageReservation.mockResolvedValueOnce({
      reservation: BASE_RESERVATION,
      venue: null,
      timeUpgrade: null,
      timeUpgradeEligibility: {
        eligible: false,
        reason: "EXCLUDED_DEPOSIT",
        notificationChannels: ["email"],
      },
    });

    const { container } = renderWithLocale({
      token: "tok-confirm",
      reservation: BASE_RESERVATION,
      ianaTimezone: "America/New_York",
      fetchOnMount: true,
      now: BASE_NOW,
    });

    await waitFor(() => {
      expect(mockApi.manageReservation).toHaveBeenCalledWith("tok-confirm");
    });
    expect(container.firstChild).toBeNull();
  });

  it("uses only Rialto tokens and logical CSS properties with coarse-pointer 44px floor", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/components/manage-reservation/TimeUpgradeCard.module.css"),
      "utf-8"
    );
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).toMatch(/min-inline-size:\s*0/);
    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)/);
    expect(css).toMatch(/min-block-size:\s*44px/);
  });
});
