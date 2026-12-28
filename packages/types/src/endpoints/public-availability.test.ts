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
      "waitlistPaused",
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

describe("publicAvailabilityEndpoints.overflow", () => {
  const overflowDef = publicAvailabilityEndpoints.overflow;

  it("keeps the mounted path and answers 200, 400, 404, and 429", () => {
    expect(PUBLIC_OVERFLOW_AVAILABILITY_PATH).toBe("/public/v1/venues/:slug/overflow-availability");
    expect(overflowDef.method).toBe("GET");
    expect(overflowDef.path).toBe(PUBLIC_OVERFLOW_AVAILABILITY_PATH);
    expect(Object.keys(overflowDef.responses).map(Number)).toEqual([200, 400, 404, 429]);
  });

  it("requires date, partySize, and HH:mm preferredTime", () => {
    expect(
      overflowDef.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        preferredTime: "19:30",
      }).success
    ).toBe(true);
    expect(
      overflowDef.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
      }).success
    ).toBe(false);
    expect(
      overflowDef.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        preferredTime: "7pm",
      }).success
    ).toBe(false);
    expect(
      overflowDef.query.safeParse({
        date: "2026-06-15",
        partySize: "4",
        preferredTime: "24:00",
      }).success
    ).toBe(false);
  });

  it("200 wire body returns only siblings with name, slug, ianaTimezone, and slots", () => {
    const body = (
      overflowDef.responses[200] as { body: Parameters<typeof toResponseJsonSchema>[0] }
    ).body;
    const schema = toResponseJsonSchema(body) as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties)).toEqual(["siblings"]);
    expect(
      body.safeParse({
        siblings: [
          {
            name: "Sister Bistro",
            slug: "sister-bistro",
            ianaTimezone: "America/Los_Angeles",
            slots: ["2026-06-15T19:15:00.000Z"],
          },
        ],
      }).success
    ).toBe(true);
    expect(body.safeParse({ siblings: [] }).success).toBe(true);
  });
});
