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

describe("availability and pause field descriptors", () => {
  it("change_tonight_availability: change is a select of the five kinds, each shows only its own fields", () => {
    const input = { change: "close_early", closeAt: "22:00", service: "Dinner" };
    const fields = fieldsOf("change_tonight_availability", input);
    expect(fields.find((f) => f.field === "change")?.options?.map((o) => o.value)).toEqual([
      "pause_online",
      "close_early",
      "stop_window",
      "block_tables",
      "pacing",
    ]);
    expect(kinds("change_tonight_availability", input)).toEqual({
      change: "select",
      closeAt: "time",
      service: "text",
    });
    expect(kinds("change_tonight_availability", { change: "block_tables" })).toEqual({
      change: "select",
      from: "time",
      to: "time",
      tables: "tags",
    });
    expect(kinds("change_tonight_availability", { change: "pacing" })).toEqual({
      change: "select",
      covers: "number",
    });
    expect(fields.find((f) => f.field === "closeAt")?.value).toBe("22:00");
  });

  it("end_tonight_change: change select and a start time", () => {
    expect(kinds("end_tonight_change", { change: "stop_window", from: "19:00" })).toEqual({
      change: "select",
      from: "time",
    });
  });

  it("undo_availability_change: the summary is shown as text", () => {
    expect(kinds("undo_availability_change", { summary: "Paused online booking" })).toEqual({
      summary: "text",
    });
  });

  it("pause_online_booking: until and a guest message", () => {
    expect(kinds("pause_online_booking", { until: "2026-12-10", message: "Back soon" })).toEqual({
      until: "text",
      message: "longText",
    });
  });

  it("pause_tables and resume_tables: tables are tags", () => {
    expect(kinds("pause_tables", { tables: ["T1"], until: "2026-12-10" })).toEqual({
      tables: "tags",
      until: "text",
    });
    expect(kinds("resume_tables", { tables: ["T1"] })).toEqual({ tables: "tags" });
  });

  it("resume_online_booking takes no input and shows no fields", () => {
    expect(describeFields("resume_online_booking", schemaOf("resume_online_booking"), {})).toEqual(
      []
    );
  });
});
