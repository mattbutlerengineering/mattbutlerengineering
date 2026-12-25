import type { z } from "zod";
import { describe, expect, it } from "vitest";
import { toResponseJsonSchema } from "../schemas/json-schema.js";
import {
  PUBLIC_AVAILABILITY_PATH,
  PUBLIC_OVERFLOW_AVAILABILITY_PATH,
  publicAvailabilityEndpoints,
} from "./public-availability.js";

const def = publicAvailabilityEndpoints.list;

describe("publicAvailabilityEndpoints.list", () => {
  it("keeps the mounted path and answers 200, 400 and 404", () => {
    expect(PUBLIC_AVAILABILITY_PATH).toBe("/public/v1/venues/:slug/availability");
    expect(def.method).toBe("GET");
    expect(def.path).toBe(PUBLIC_AVAILABILITY_PATH);
    expect(Object.keys(def.responses).map(Number)).toEqual([200, 400, 404]);
  });

  it("query: date and partySize required, time optional HH:mm, windowMinutes optional 0..240", () => {
    expect(def.query.safeParse({ date: "2026-06-15", partySize: "4" }).success).toBe(true);
    expect(def.query.safeParse({ date: "2026-06-15", partySize: "4", time: "19:30" }).success).toBe(
      true
    );
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "30",
      }).success
    ).toBe(true);
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "0",
      }).success
    ).toBe(true);
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "240",
      }).success
    ).toBe(true);
    expect(def.query.safeParse({ date: "2026-06-15" }).success).toBe(false);
    expect(def.query.safeParse({ date: "2026-06-15", partySize: "4", time: "7pm" }).success).toBe(
      false
    );
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "241",
      }).success
    ).toBe(false);
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "-15",
      }).success
    ).toBe(false);
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "abc",
      }).success
    ).toBe(false);
    expect(
      def.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        time: "19:00",
        windowMinutes: "030",
      }).success
    ).toBe(false);
  });

  it("200 wire body carries data plus the optional closure, bookingPaused and waitlistTimes", () => {
    const body = (def.responses[200] as { body: Parameters<typeof toResponseJsonSchema>[0] }).body;
    const schema = toResponseJsonSchema(body) as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties).sort()).toEqual([
      "bookingPaused",
      "closure",
      "data",
      "offers",
      "waitlistTimes",
    ]);
    expect(body.safeParse({ data: [] }).success).toBe(true);
    expect(
      body.safeParse({
        data: [],
        closure: { message: "Closed for a private event" },
        bookingPaused: { message: "Paused", phone: "555-0100" },
        waitlistTimes: [{ time: "19:00", start: "2026-06-15T19:00:00.000Z", reason: "no_table" }],
      }).success
    ).toBe(true);
  });
});

describe("publicAvailabilityEndpoints.overflow (#13701)", () => {
  const overflow = publicAvailabilityEndpoints.overflow;

  it("is a public GET answering 200, 400 and 404", () => {
    expect(PUBLIC_OVERFLOW_AVAILABILITY_PATH).toBe("/public/v1/venues/:slug/overflow-availability");
    expect(overflow.method).toBe("GET");
    expect(overflow.path).toBe(PUBLIC_OVERFLOW_AVAILABILITY_PATH);
    expect(Object.keys(overflow.responses).map(Number)).toEqual([200, 400, 404]);
  });

  it("query: date and partySize required, preferredTime optional HH:mm", () => {
    expect(overflow.query.safeParse({ date: "2026-06-15", partySize: "4" }).success).toBe(true);
    expect(
      overflow.query.safeParse({ date: "2026-06-15", partySize: "4", preferredTime: "19:30" })
        .success
    ).toBe(true);
    expect(
      overflow.query.safeParse({ date: "2026-06-15", partySize: "4", preferredTime: "7pm" }).success
    ).toBe(false);
    expect(overflow.query.safeParse({ partySize: "4" }).success).toBe(false);
  });

  it("response carries only venue name, slug and slot times (no ids, no PII)", () => {
    const body = (overflow.responses[200] as { body: z.ZodType }).body;
    const ok = {
      data: {
        siblings: [
          { name: "Oak Annex", slug: "oak-annex", slots: [{ time: "2026-06-15T19:00:00Z" }] },
        ],
      },
    };
    expect(body.safeParse(ok).success).toBe(true);
    expect(body.safeParse({ data: { siblings: [] } }).success).toBe(true);
    const parsed = body.safeParse({
      data: {
        siblings: [{ name: "A", slug: "a", id: "venue_9", slots: [{ time: "t", tableId: "t1" }] }],
      },
    });
    expect(JSON.stringify(parsed.success ? parsed.data : {})).not.toMatch(/venue_9|t1/);
  });
});
