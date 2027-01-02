import { describe, it, expect } from "vitest";
import { z } from "zod";
import { describeFields, fieldErrorsOf, type FieldConfigs } from "./gen-field-descriptors.js";

const schema = z.object({
  guestName: z.string(),
  partySize: z.number(),
  status: z.enum(["AVAILABLE", "DIRTY"]),
  notes: z.string().optional(),
  venueId: z.string().optional(),
});

const CONFIGS: FieldConfigs = {
  demo: {
    guestName: { label: "Guest" },
    partySize: { kind: "partySize", label: "Party size" },
    status: { label: "Status", options: { AVAILABLE: "Available", DIRTY: "Dirty" } },
    notes: { kind: "longText", label: "Notes" },
  },
};

describe("describeFields", () => {
  it("derives one descriptor per configured field, with value, and never venueId", () => {
    const fields = describeFields("demo", schema, { guestName: "Smith", partySize: 4 }, CONFIGS);
    expect(fields).toEqual([
      { field: "guestName", kind: "text", label: "Guest", value: "Smith" },
      { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
      {
        field: "status",
        kind: "select",
        label: "Status",
        value: undefined,
        options: [
          { value: "AVAILABLE", label: "Available" },
          { value: "DIRTY", label: "Dirty" },
        ],
      },
      { field: "notes", kind: "longText", label: "Notes", value: undefined },
    ]);
  });

  it("returns undefined for a tool with no configuration (keeps the current path)", () => {
    expect(describeFields("other", schema, {}, CONFIGS)).toBeUndefined();
  });

  it("attaches errors to their field", () => {
    const fields = describeFields("demo", schema, {}, CONFIGS, { partySize: "Too few" });
    expect(fields?.find((f) => f.field === "partySize")?.error).toBe("Too few");
  });
});

describe("describeFields with looked-up context", () => {
  const tableSchema = z.object({ table: z.string(), status: z.enum(["AVAILABLE", "DIRTY"]) });
  const tableConfigs: FieldConfigs = {
    demo: {
      table: { kind: "table", label: "Table" },
      status: { label: "Status", options: { AVAILABLE: "Available", DIRTY: "Dirty" } },
    },
  };

  it("sends the venue's tables as the options of a table field", () => {
    const options = [
      { value: "T1", label: "T1" },
      { value: "T2", label: "Window" },
    ];
    const fields = describeFields(
      "demo",
      tableSchema,
      { table: "T2" },
      tableConfigs,
      {},
      { options: { table: options } }
    );
    expect(fields?.[0]).toMatchObject({ field: "table", kind: "table", value: "T2", options });
  });

  it("lets a looked-up value replace the model's (a resolved table name)", () => {
    const fields = describeFields(
      "demo",
      tableSchema,
      { table: "window" },
      tableConfigs,
      {},
      { values: { table: "Window" } }
    );
    expect(fields?.[0]?.value).toBe("Window");
  });

  it("shows a fixed field as a select holding only its own value", () => {
    const configs: FieldConfigs = { demo: { id: { label: "Booking", fixed: true } } };
    const fields = describeFields("demo", z.object({ id: z.string() }), { id: "r1" }, configs);
    expect(fields).toEqual([
      {
        field: "id",
        kind: "select",
        label: "Booking",
        value: "r1",
        options: [{ value: "r1", label: "r1" }],
      },
    ]);
  });

  it("labels a fixed field from the lookup", () => {
    const configs: FieldConfigs = { demo: { id: { label: "Booking", fixed: true } } };
    const fields = describeFields(
      "demo",
      z.object({ id: z.string() }),
      { id: "r1" },
      configs,
      {},
      { options: { id: [{ value: "r1", label: "Okafor, party of 4" }] } }
    );
    expect(fields?.[0]?.options).toEqual([{ value: "r1", label: "Okafor, party of 4" }]);
  });
});

describe("the configured write tools", () => {
  it.each([
    "create_reservation",
    "modify_reservation",
    "cancel_reservation",
    "seat_reservation",
    "mark_no_show",
    "seat_walk_in",
    "update_table_status",
    "approve_autopilot_move",
  ])("%s has a field for every input it offers", (name) => {
    const shape = Object.fromEntries(
      [
        "reservationId",
        "guestName",
        "date",
        "startTime",
        "endTime",
        "partySize",
        "tableId",
        "table",
        "notes",
        "note",
        "reason",
        "status",
        "party",
        "to",
      ].map((key) => [key, z.any()])
    );
    const fields = describeFields(name, z.object(shape), {});
    expect(fields?.length).toBeGreaterThan(0);
    expect(fields?.some((f) => f.field === "venueId")).toBe(false);
  });

  it("omits no_show from cancel_reservation reason options", () => {
    const cancelSchema = z.object({
      reservationId: z.string(),
      reason: z.enum(["guest_cancelled", "restaurant_cancelled", "other"]).optional(),
      note: z.string().optional(),
    });
    const fields = describeFields("cancel_reservation", cancelSchema, { reservationId: "r1" });
    const reasonField = fields?.find((f) => f.field === "reason");
    expect(reasonField?.options?.map((o) => o.value)).toEqual([
      "guest_cancelled",
      "restaurant_cancelled",
      "other",
    ]);
  });
});

describe("fieldErrorsOf", () => {
  it("maps zod issues to the first message per top-level field", () => {
    const parsed = schema.safeParse({ guestName: 3, partySize: "x", status: "DIRTY" });
    if (parsed.success) throw new Error("expected failure");
    expect(Object.keys(fieldErrorsOf(parsed.error)).sort()).toEqual(["guestName", "partySize"]);
  });
});

describe("describeFields for a Tonight change", () => {
  const tonight = z.object({
    change: z.enum(["pause_online", "close_early", "stop_window", "block_tables", "pacing"]),
    closeAt: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    service: z.string().optional(),
    tables: z.array(z.string()).optional(),
    covers: z.number().optional(),
  });
  const names = (input: unknown, errors: Record<string, string> = {}) =>
    describeFields("change_tonight_availability", tonight, input, undefined, errors)?.map(
      (f) => f.field
    );

  it("shows only the change picker for pausing online booking", () => {
    expect(names({ change: "pause_online" })).toEqual(["change"]);
  });

  it("shows only the fields the chosen change takes", () => {
    expect(names({ change: "close_early", closeAt: "21:00" })).toEqual([
      "change",
      "closeAt",
      "service",
    ]);
    expect(names({ change: "stop_window", from: "18:00", to: "19:00" })).toEqual([
      "change",
      "from",
      "to",
    ]);
    expect(names({ change: "block_tables", tables: ["T1"] })).toEqual([
      "change",
      "from",
      "to",
      "tables",
    ]);
    expect(names({ change: "pacing", covers: 10 })).toEqual(["change", "covers"]);
  });

  it("keeps a field that carries an error, whatever the change", () => {
    expect(names({ change: "pause_online" }, { covers: "Not used" })).toContain("covers");
  });
});
