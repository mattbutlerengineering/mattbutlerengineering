import { describe, it, expect } from "vitest";
import {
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

  it("accepts the optional fields", () => {
    const parsed = EventRequestBodySchema.safeParse({
      ...valid,
      guestPhone: "+1 555 000 1111",
      occasion: "Birthday",
      budgetBand: EVENT_REQUEST_BUDGET_BANDS[0],
      notes: "Long table by the window",
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ["missing email", { guestEmail: undefined }],
    ["invalid email", { guestEmail: "not-an-email" }],
    ["blank name", { guestName: "   " }],
    ["fractional party size", { partySize: 12.5 }],
    ["zero party size", { partySize: 0 }],
    ["impossible date", { requestedDate: "2027-02-31" }],
    ["unknown budget band", { budgetBand: "lots" }],
  ])("rejects %s", (_label, patch) => {
    expect(EventRequestBodySchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe("EventRequestResultSchema", () => {
  it("describes the created request", () => {
    expect(EventRequestResultSchema.safeParse({ id: "evr_1", status: "NEW" }).success).toBe(true);
  });
});

describe("json schema exports", () => {
  it("exports a request body and a registered result schema", () => {
    expect(eventRequestBodyJsonSchema).toBeTypeOf("object");
    expect(eventRequestResultJsonSchema.$id).toBe("EventRequestResult");
  });
});
