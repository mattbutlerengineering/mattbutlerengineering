import { describe, it, expect, vi } from "vitest";
import type { Reservation } from "@mbe/types";
import { InvalidRecipientError } from "../notifications/index.js";
import { runEffects } from "./run.js";
import { planEffects } from "./plan.js";
import { createInMemoryEvents, createInMemoryJobs, createInMemoryMessaging } from "./in-memory.js";
import type { EffectPorts, PlannedEffect } from "./ports.js";

const reservation = { id: "res-1", venueId: "venue-1" } as Reservation;
const payload = { reservationId: "res-1", venueId: "venue-1" };

function setup() {
  const messaging = createInMemoryMessaging();
  const jobs = createInMemoryJobs();
  const events = createInMemoryEvents();
  const ports: EffectPorts = { messaging, jobs, events };
  const logger = { error: vi.fn() };
  return { messaging, jobs, events, ports, logger };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

const evt: PlannedEffect = {
  effect: {
    port: "events",
    event: { type: "reservation:updated", venueId: "venue-1", data: reservation },
  },
  timing: "await",
  onFailure: "log",
};
const modified = (
  timing: "await" | "background",
  onFailure: "log" | "propagate"
): PlannedEffect => ({
  effect: {
    port: "messaging",
    message: { kind: "booking-modified", reservation, manageToken: "t" },
  },
  timing,
  onFailure,
});
const schedule = (
  timing: "await" | "background",
  onFailure: "log" | "propagate"
): PlannedEffect => ({
  effect: {
    port: "jobs",
    op: {
      op: "schedule",
      jobType: "booking-reminder",
      jobId: "booking-reminder_res-1",
      delayMs: 7,
      payload,
    },
  },
  timing,
  onFailure,
});
const replace: PlannedEffect = {
  effect: {
    port: "jobs",
    op: {
      op: "replace-if-present",
      jobType: "booking-reminder",
      jobId: "booking-reminder_res-1",
      delayMs: 9,
      payload,
    },
  },
  timing: "await",
  onFailure: "log",
};

describe("runEffects — executor", () => {
  it("a failed confirmation email still schedules both reminders (#15696)", async () => {
    const now = new Date("2027-01-01T00:00:00.000Z");
    const startTime = new Date("2027-01-04T00:00:00.000Z").toISOString();
    const planned = planEffects(
      {
        kind: "hold-confirmed",
        door: "public-hold",
        reservation: { ...reservation, startTime },
        manageToken: "t",
      },
      { outbound: "live" },
      now
    );
    const { ports, logger, messaging, jobs } = setup();
    messaging.failNext("booking-confirmation");

    await runEffects(planned, ports, logger);
    await flush();

    expect(jobs.jobs.has("booking-reminder_res-1")).toBe(true);
    expect(jobs.jobs.has("day-of-reminder_res-1")).toBe(true);
  });

  it("runs awaited effects in sequence before resolving", async () => {
    const { ports, logger, messaging, events, jobs } = setup();
    await runEffects([modified("await", "log"), schedule("await", "log"), evt], ports, logger);
    expect(messaging.sent).toHaveLength(1);
    expect(jobs.jobs.has("booking-reminder_res-1")).toBe(true);
    expect(events.published).toHaveLength(1);
  });

  it("an awaited `propagate` failure reaches the caller and stops later awaited effects", async () => {
    const { ports, logger, messaging, events } = setup();
    messaging.failNext("booking-modified");
    await expect(runEffects([modified("await", "propagate"), evt], ports, logger)).rejects.toThrow(
      "scripted booking-modified failure"
    );
    expect(events.published).toHaveLength(0);
  });

  it("an awaited `log` failure is logged and the next effect still runs", async () => {
    const { ports, logger, messaging, events } = setup();
    messaging.failNext("booking-modified");
    await runEffects([modified("await", "log"), evt], ports, logger);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(events.published).toHaveLength(1);
  });

  it("background effects are detached: the caller resolves before they settle", async () => {
    const { ports, logger, messaging } = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const send = messaging.send.bind(messaging);
    ports.messaging = { send: async (m) => (await gate, send(m)) };
    await runEffects([modified("background", "log")], ports, logger);
    expect(messaging.sent).toHaveLength(0);
    release();
    await flush();
    expect(messaging.sent).toHaveLength(1);
  });

  it("a background `propagate` failure stops the chain and is logged once", async () => {
    const { ports, logger, messaging, jobs } = setup();
    messaging.failNext("booking-modified");
    await runEffects(
      [modified("background", "propagate"), schedule("background", "propagate")],
      ports,
      logger
    );
    await flush();
    expect(jobs.jobs.size).toBe(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("a background `log` failure is logged and the chain continues", async () => {
    const { ports, logger, messaging, jobs } = setup();
    messaging.failNext("booking-modified");
    await runEffects(
      [modified("background", "log"), schedule("background", "propagate")],
      ports,
      logger
    );
    await flush();
    expect(jobs.jobs.size).toBe(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("a background failure is reported with the transition name and effect kind", async () => {
    const { ports, logger, messaging } = setup();
    const report = vi.fn();
    messaging.failNext("booking-modified");
    await runEffects([modified("background", "log")], ports, logger, {
      transition: "modified",
      report,
    });
    await flush();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      transition: "modified",
      port: "messaging",
      kind: "booking-modified",
    });
  });

  it("an invalid-recipient failure is logged with context but not reported as an error", async () => {
    const { ports, logger } = setup();
    const report = vi.fn();
    ports.messaging = {
      send: vi.fn().mockRejectedValue(new InvalidRecipientError("Invalid `to` field")),
    };
    await runEffects([modified("background", "log")], ports, logger, {
      transition: "modified",
      report,
    });
    await flush();
    expect(report).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res-1" }),
      expect.any(String)
    );
  });

  it("a background job failure is reported with its job type, not only the op", async () => {
    const { ports, logger } = setup();
    const report = vi.fn();
    ports.jobs = {
      schedule: async () => {
        throw new Error("redis down");
      },
      cancel: async () => false,
    };
    await runEffects([schedule("background", "log")], ports, logger, {
      transition: "created",
      report,
    });
    await flush();
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      transition: "created",
      port: "jobs",
      kind: "schedule:booking-reminder",
    });
  });

  it("a throwing reporter cannot reject the detached chain or stop it", async () => {
    const { ports, logger, messaging, jobs } = setup();
    messaging.failNext("booking-modified");
    const report = vi.fn(() => {
      throw new Error("reporter broke");
    });
    await runEffects(
      [modified("background", "log"), schedule("background", "propagate")],
      ports,
      logger,
      { transition: "modified", report }
    );
    await flush();
    expect(report).toHaveBeenCalledTimes(1);
    expect(jobs.jobs.size).toBe(1);
  });

  it("passes a reminder's rerun on to the scheduler", async () => {
    const { ports, logger, jobs } = setup();
    const schedule = vi.spyOn(jobs, "schedule");
    const op = {
      op: "schedule",
      jobType: "booking-reminder",
      jobId: "booking-reminder_res-1",
      delayMs: 9,
      payload,
      rerun: true,
    } as const;
    await runEffects(
      [{ effect: { port: "jobs", op }, timing: "await", onFailure: "propagate" }],
      ports,
      logger
    );
    expect(schedule.mock.calls[0]?.[4]).toEqual({ rerun: true });
  });

  it("replace-if-present schedules only when cancel removed an existing job", async () => {
    const { ports, logger, jobs } = setup();
    await runEffects([replace], ports, logger);
    expect(jobs.jobs.size).toBe(0);

    await jobs.schedule("booking-reminder", payload, 1, "booking-reminder_res-1");
    await runEffects([replace], ports, logger);
    expect(jobs.jobs.get("booking-reminder_res-1")?.delayMs).toBe(9);
  });
});

describe("D8 staff time-change chain (Review ruling 2026-10-05)", () => {
  it("a failed day-before replacement does not suppress the day-of replacement", async () => {
    const HOUR = 60 * 60 * 1000;
    const now = new Date("2030-06-01T12:00:00.000Z");
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR).toISOString();
    const before = {
      id: "res-1",
      venueId: "venue-1",
      status: "CONFIRMED",
      date: at(72).slice(0, 10),
      startTime: at(72),
      endTime: at(74),
    } as Reservation;
    const after = { ...before, startTime: at(96), endTime: at(98) } as Reservation;
    const planned = planEffects(
      { kind: "staff-updated", before, after, patch: { startTime: at(96) } },
      { outbound: "live" },
      now
    );

    const { ports, logger, jobs } = setup();
    await jobs.schedule("booking-reminder", payload, 1, "booking-reminder_res-1");
    await jobs.schedule("day-of-reminder", payload, 1, "day-of-reminder_res-1");
    const flakyJobs: EffectPorts["jobs"] = {
      schedule: (...args) => jobs.schedule(...args),
      cancel: async (jobId) => {
        if (jobId === "booking-reminder_res-1") throw new Error("redis down");
        return jobs.cancel(jobId);
      },
    };

    await runEffects(planned, { ...ports, jobs: flakyJobs }, logger);
    await flush();

    expect(jobs.jobs.get("day-of-reminder_res-1")?.delayMs).toBe(94 * HOUR);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("moving close-in and then back out restores the originally scheduled 24h reminder (#15242)", async () => {
    const HOUR = 60 * 60 * 1000;
    const now = new Date("2030-06-01T12:00:00.000Z");
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR).toISOString();
    const resAt = (hours: number) =>
      ({
        id: "res-1",
        venueId: "venue-1",
        status: "CONFIRMED",
        date: at(hours).slice(0, 10),
        startTime: at(hours),
        endTime: at(hours + 2),
      }) as Reservation;

    const { ports, logger, jobs } = setup();
    await jobs.schedule("booking-reminder", payload, 144 * HOUR, "booking-reminder_res-1");
    await jobs.schedule("day-of-reminder", payload, 166 * HOUR, "day-of-reminder_res-1");

    // Move 1: close-in (5h out) -> 24h reminder move-cancelled, 2h replaced.
    await runEffects(
      planEffects(
        {
          kind: "staff-updated",
          before: resAt(168),
          after: resAt(5),
          patch: { startTime: at(5) },
        },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.jobs.has("booking-reminder_res-1")).toBe(false);
    expect(jobs.movedCancelled.has("booking-reminder_res-1")).toBe(true);
    expect(jobs.jobs.get("day-of-reminder_res-1")?.delayMs).toBe(3 * HOUR);

    // Move 2: repeated close-in move (4h out) -> 24h marker survives.
    await runEffects(
      planEffects(
        {
          kind: "staff-updated",
          before: resAt(5),
          after: resAt(4),
          patch: { startTime: at(4) },
        },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.movedCancelled.has("booking-reminder_res-1")).toBe(true);

    // Move 3: back out to 1 week -> both 24h and 2h reminders are pending at the new times.
    await runEffects(
      planEffects(
        {
          kind: "staff-updated",
          before: resAt(4),
          after: resAt(168),
          patch: { startTime: at(168) },
        },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.jobs.get("booking-reminder_res-1")?.delayMs).toBe(144 * HOUR);
    expect(jobs.jobs.get("day-of-reminder_res-1")?.delayMs).toBe(166 * HOUR);
    expect(jobs.movedCancelled.size).toBe(0);
  });

  it("moving close-in and back out never creates a reminder for a booking that never had one (#15242)", async () => {
    const HOUR = 60 * 60 * 1000;
    const now = new Date("2030-06-01T12:00:00.000Z");
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR).toISOString();
    const resAt = (hours: number) =>
      ({
        id: "res-1",
        venueId: "venue-1",
        status: "CONFIRMED",
        date: at(hours).slice(0, 10),
        startTime: at(hours),
        endTime: at(hours + 2),
      }) as Reservation;

    const { ports, logger, jobs } = setup();
    await runEffects(
      planEffects(
        { kind: "staff-updated", before: resAt(168), after: resAt(5), patch: { startTime: at(5) } },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    await runEffects(
      planEffects(
        {
          kind: "staff-updated",
          before: resAt(5),
          after: resAt(168),
          patch: { startTime: at(168) },
        },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.jobs.size).toBe(0);
    expect(jobs.movedCancelled.size).toBe(0);
  });

  it("cancelling a booking after a close-in move clears its move-cancel marker (#15242)", async () => {
    const HOUR = 60 * 60 * 1000;
    const now = new Date("2030-06-01T12:00:00.000Z");
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR).toISOString();
    const resAt = (hours: number) =>
      ({
        id: "res-1",
        venueId: "venue-1",
        status: "CONFIRMED",
        date: at(hours).slice(0, 10),
        startTime: at(hours),
        endTime: at(hours + 2),
        updatedAt: now.toISOString(),
      }) as Reservation;

    const { ports, logger, jobs } = setup();
    await jobs.schedule("booking-reminder", payload, 144 * HOUR, "booking-reminder_res-1");

    // Move close-in -> sets move-cancel marker.
    await runEffects(
      planEffects(
        { kind: "staff-updated", before: resAt(168), after: resAt(5), patch: { startTime: at(5) } },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.movedCancelled.has("booking-reminder_res-1")).toBe(true);

    // Permanent cancel -> clears move-cancel marker.
    await runEffects(
      planEffects(
        {
          kind: "cancelled",
          door: "staff-patch",
          reservation: resAt(5),
          updated: { ...resAt(5), status: "CANCELLED" },
          manageToken: "tok",
          initiator: "staff",
        },
        { outbound: "live" },
        now
      ),
      ports,
      logger
    );
    await flush();
    expect(jobs.movedCancelled.size).toBe(0);
    expect(jobs.jobs.size).toBe(0);
  });
});
