import { describe, it, expect } from "vitest";
import {
  eventEndMinute,
  EventPipelineSummarySchema,
  EventRequestBodySchema,
  EventRequestResultSchema,
  EVENT_REQUEST_BUDGET_BANDS,
} from "./event-request.js";
import { eventRequestBodyJsonSchema, eventRequestResultJsonSchema } from "./json-schema.js";

const valid = {
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  partySize: 24,
  requestedDate: "2027-03-14",
};

describe("EventRequestBodySchema", () => {
  it("accepts the required fields alone", () => {
    expect(EventRequestBodySchema.safeParse(valid).success).toBe(true);
  });

  it("accepts the optional fields including a valid HH:MM time window", () => {
    const parsed = EventRequestBodySchema.safeParse({
      ...valid,
      guestPhone: "+1 555 000 1111",
      startTime: "18:00",
      endTime: "22:00",
      occasion: "Birthday",
      budgetBand: EVENT_REQUEST_BUDGET_BANDS[0],
      notes: "Long table by the window",
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts startTime without endTime", () => {
    expect(EventRequestBodySchema.safeParse({ ...valid, startTime: "18:30" }).success).toBe(true);
  });

  it.each([
    ["missing email", { guestEmail: undefined }],
    ["invalid email", { guestEmail: "not-an-email" }],
    ["blank name", { guestName: "   " }],
    ["fractional party size", { partySize: 12.5 }],
    ["zero party size", { partySize: 0 }],
    ["impossible date", { requestedDate: "2027-02-31" }],
    ["unknown budget band", { budgetBand: "lots" }],
    ["a phone with too few digits", { guestPhone: "call me" }],
    ["invalid startTime format", { startTime: "6:00" }],
    ["out-of-range startTime", { startTime: "24:00" }],
    ["invalid endTime format", { startTime: "18:00", endTime: "25:00" }],
    ["endTime without startTime", { endTime: "22:00" }],
    ["endTime equal to startTime", { startTime: "18:00", endTime: "18:00" }],
    ["endTime before startTime", { startTime: "22:00", endTime: "18:00" }],
    ["an end mistyped as the next morning", { startTime: "18:00", endTime: "08:00" }],
    ["an end most of a day later", { startTime: "07:00", endTime: "05:00" }],
  ])("rejects %s", (_label, patch) => {
    expect(EventRequestBodySchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe("an event that runs past midnight (#14423)", () => {
  it.each([
    ["19:00", "00:00", 24 * 60],
    ["19:00", "01:30", 25 * 60 + 30],
    ["12:00", "00:00", 24 * 60],
    ["18:00", "22:00", 22 * 60],
  ])("%s to %s ends at minute %i of its day", (startTime, endTime, minute) => {
    expect(EventRequestBodySchema.safeParse({ ...valid, startTime, endTime }).success).toBe(true);
    expect(eventEndMinute(startTime, endTime)).toBe(minute);
  });

  it.each([
    ["21:00", "19:00"],
    ["18:00", "18:00"],
    ["18:00", "08:00"],
  ])("%s to %s is no event", (startTime, endTime) => {
    expect(eventEndMinute(startTime, endTime)).toBeNull();
  });
});

describe("EventRequestResultSchema", () => {
  it("describes the created request", () => {
    expect(EventRequestResultSchema.safeParse({ id: "evr_1", status: "NEW" }).success).toBe(true);
  });
});

describe("EventPipelineSummarySchema", () => {
  it("validates pipeline counts and integer cents totals", () => {
    const parsed = EventPipelineSummarySchema.safeParse({
      newCount: 2,
      newRevenueCents: 350_000,
      proposedCount: 1,
      proposedRevenueCents: 200_000,
      acceptedCount: 1,
      acceptedRevenueCents: 500_000,
      totalRevenueCents: 1_050_000,
    });
    expect(parsed.success).toBe(true);
  });
});

describe("json schema exports", () => {
  it("exports a request body and a registered result schema", () => {
    expect(eventRequestBodyJsonSchema).toBeTypeOf("object");
    expect(eventRequestResultJsonSchema.$id).toBe("EventRequestResult");
  });
});
