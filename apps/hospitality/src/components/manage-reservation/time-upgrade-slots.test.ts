import { describe, expect, it } from "vitest";
import {
  computeEffectiveCutoffIso,
  computeTargetTimeCandidates,
  resolveNotificationChannelKey,
} from "./time-upgrade-slots.js";

describe("time-upgrade-slots", () => {
  it("excludes search slots before the venue service date while keeping overnight slots", () => {
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-11T05:00:00.000Z", // 01:00 EDT
      ianaTimezone: "America/New_York",
      now: new Date("2026-07-09T18:00:00.000Z"),
      candidateSlots: [
        { time: "2026-07-10T03:15:00.000Z", available: true }, // July 9, 23:15 EDT
        { time: "2026-07-11T03:15:00.000Z", available: true }, // July 10, 23:15 EDT
        { time: "2026-07-11T04:15:00.000Z", available: true }, // July 11, 00:15 EDT
      ],
    });

    expect(candidates.filter((c) => c.localTime.endsWith(":15")).map((c) => c.iso)).toEqual([
      "2026-07-11T03:15:00.000Z",
      "2026-07-11T04:15:00.000Z",
    ]);
  });

  it("keeps earlier choices on both sides of midnight for overnight service", () => {
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-11T05:00:00.000Z", // 01:00 EDT
      ianaTimezone: "America/New_York",
      preferredTime: "00:15",
      now: new Date("2026-07-09T18:00:00.000Z"),
    });

    expect(candidates.map((c) => c.localTime)).toEqual([
      "21:00",
      "21:30",
      "22:00",
      "22:30",
      "23:00",
      "23:30",
      "00:00",
      "00:15",
      "00:30",
    ]);
    expect(candidates.slice(5, 8).map((c) => c.iso)).toEqual([
      "2026-07-11T03:30:00.000Z",
      "2026-07-11T04:00:00.000Z",
      "2026-07-11T04:15:00.000Z",
    ]);
  });

  it("builds earlier valid target slots strictly before the reservation start and after now", () => {
    // 2026-07-10 19:30 EDT = 23:30 UTC
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-10T23:30:00.000Z",
      ianaTimezone: "America/New_York",
      cutoffAt: "2026-07-10T21:30:00.000Z",
      now: new Date("2026-07-10T18:00:00.000Z"),
    });

    expect(candidates.length).toBeGreaterThan(0);
    expect(
      candidates.every((c) => Date.parse(c.iso) < Date.parse("2026-07-10T23:30:00.000Z"))
    ).toBe(true);
    expect(
      candidates.every((c) => Date.parse(c.iso) > Date.parse("2026-07-10T18:00:00.000Z"))
    ).toBe(true);
    expect(candidates.some((c) => c.localTime === "19:00")).toBe(true);
    expect(candidates.some((c) => c.localTime === "18:00")).toBe(true);
  });

  it("includes preferredTime from search when it is earlier and valid", () => {
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-10T23:30:00.000Z",
      ianaTimezone: "America/New_York",
      cutoffAt: "2026-07-10T21:30:00.000Z",
      preferredTime: "18:15",
      now: new Date("2026-07-10T18:00:00.000Z"),
    });

    const match = candidates.find((c) => c.localTime === "18:15");
    expect(match).toBeDefined();
    expect(match?.iso).toBe("2026-07-10T22:15:00.000Z");
  });

  it("clamps effective cutoff strictly before targetStartTime when target precedes original cutoff", () => {
    // Original 20:00 EDT (00:00Z next day), server cutoff 18:00 EDT (22:00Z)
    // Target 17:00 EDT (21:00Z) -> cutoff must be < 21:00Z
    const effective = computeEffectiveCutoffIso(
      "2026-07-10T22:00:00.000Z",
      "2026-07-10T21:00:00.000Z",
      "2026-07-11T00:00:00.000Z"
    );
    expect(effective).not.toBeNull();
    expect(Date.parse(effective!)).toBeLessThan(Date.parse("2026-07-10T21:00:00.000Z"));

    // Target 19:00 EDT (23:00Z) -> original server cutoff 22:00Z is already < 23:00Z
    const unclamped = computeEffectiveCutoffIso(
      "2026-07-10T22:00:00.000Z",
      "2026-07-10T23:00:00.000Z",
      "2026-07-11T00:00:00.000Z"
    );
    expect(unclamped).toBe("2026-07-10T22:00:00.000Z");
  });

  it("omits nonexistent spring-forward gap times in America/New_York", () => {
    // 2026-03-08 02:00–02:59 does not exist in America/New_York
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-03-08",
      originalStartTime: "2026-03-08T09:00:00.000Z", // 04:00 EDT
      ianaTimezone: "America/New_York",
      now: new Date("2026-03-08T04:00:00.000Z"),
    });

    expect(candidates.some((c) => c.localTime === "02:30")).toBe(false);
    expect(candidates.some((c) => c.localTime === "03:00")).toBe(true);
  });

  it("excludes candidates whose effective cutoff has already passed", () => {
    const candidates = computeTargetTimeCandidates({
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-10T23:30:00.000Z", // 19:30 EDT
      ianaTimezone: "America/New_York",
      cutoffAt: "2026-07-10T21:30:00.000Z", // 17:30 EDT
      now: new Date("2026-07-10T21:20:00.000Z"), // 17:20 EDT
    });

    // 17:00 EDT has cutoff < 17:00 EDT <= now -> excluded
    expect(candidates.some((c) => c.localTime === "17:00")).toBe(false);
    // 18:00 EDT has cutoff 17:30 EDT > now -> included
    expect(candidates.some((c) => c.localTime === "18:00")).toBe(true);
  });

  it("maps notification channels to the expected i18n key", () => {
    expect(resolveNotificationChannelKey(["email", "sms"])).toBe(
      "timeUpgrades.guest.notificationEmailAndSms"
    );
    expect(resolveNotificationChannelKey(["email"])).toBe("timeUpgrades.guest.notificationEmail");
    expect(resolveNotificationChannelKey(["sms"])).toBe("timeUpgrades.guest.notificationSms");
    expect(resolveNotificationChannelKey([])).toBe("timeUpgrades.guest.notificationNone");
  });
});
