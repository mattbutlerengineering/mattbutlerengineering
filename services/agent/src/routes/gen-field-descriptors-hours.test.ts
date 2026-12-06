import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { describeFields } from "./gen-field-descriptors.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  fatal: vi.fn(),
  trace: vi.fn(),
  child: vi.fn(),
  silent: vi.fn(),
  level: "info",
} as unknown as FastifyBaseLogger;

const tools = createAgentTools(log, {} as never, { venueId: "v1" });
const schemaOf = (name: string) => (tools[name] as { inputSchema?: unknown }).inputSchema;
const fieldsOf = (name: string, input: unknown) =>
  describeFields(name, schemaOf(name), input) ?? [];
const kinds = (name: string, input: unknown) =>
  Object.fromEntries(fieldsOf(name, input).map((f) => [f.field, f.kind]));

describe("hours and closure field descriptors", () => {
  it("set_special_hours: date and three times, closes-after-midnight kept as given", () => {
    const input = {
      date: "2026-12-31",
      service: "Dinner",
      opensAt: "17:00",
      lastSeating: "23:00",
      closesAt: "01:30",
    };
    expect(kinds("set_special_hours", input)).toEqual({
      date: "date",
      service: "text",
      opensAt: "time",
      lastSeating: "time",
      closesAt: "time",
    });
    const fields = fieldsOf("set_special_hours", input);
    expect(fields.find((f) => f.field === "closesAt")?.value).toBe("01:30");
    expect(fields.find((f) => f.field === "date")?.value).toBe("2026-12-31");
  });

  it("set_regular_hours: weekdays are a days field with all seven options", () => {
    const fields = fieldsOf("set_regular_hours", {
      service: "Lunch",
      weekdays: ["Friday"],
      opensAt: "11:30",
      lastSeating: "14:00",
      closesAt: "15:00",
    });
    const days = fields.find((f) => f.field === "weekdays");
    expect(days?.kind).toBe("days");
    expect(days?.options?.map((o) => o.value)).toEqual([
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ]);
    expect(days?.value).toEqual(["Friday"]);
  });

  it("close_dates: scope select, service, dates; month-end date prefilled as is", () => {
    const fields = fieldsOf("close_dates", {
      scope: "service",
      service: "Dinner",
      date: "2026-12-31",
      endDate: "2027-01-01",
    });
    expect(fields.map((f) => [f.field, f.kind])).toEqual([
      ["scope", "select"],
      ["service", "text"],
      ["date", "date"],
      ["endDate", "date"],
    ]);
    expect(fields.find((f) => f.field === "scope")?.options).toEqual([
      { value: "whole_venue", label: "Whole venue" },
      { value: "service", label: "One service" },
    ]);
    expect(fields.find((f) => f.field === "date")?.value).toBe("2026-12-31");
  });

  it("close_repeating_days: weekdays and the span", () => {
    expect(
      kinds("close_repeating_days", {
        scope: "whole_venue",
        weekdays: ["Monday"],
        from: "2027-01-05",
        to: "2027-01-26",
      })
    ).toEqual({ scope: "select", service: "text", weekdays: "days", from: "date", to: "date" });
  });

  it("reopen_closure: shows the closure to confirm and never the readAs token", () => {
    const fields = fieldsOf("reopen_closure", {
      from: "2026-12-24",
      to: "until reopened",
      scope: "whole_venue",
      tellCancelledGuests: false,
      readAs: "token-abc",
    });
    expect(fields.map((f) => f.field)).toEqual([
      "scope",
      "service",
      "from",
      "to",
      "tellCancelledGuests",
    ]);
    expect(fields.find((f) => f.field === "tellCancelledGuests")?.kind).toBe("boolean");
    expect(JSON.stringify(fields)).not.toContain("token-abc");
  });
});
