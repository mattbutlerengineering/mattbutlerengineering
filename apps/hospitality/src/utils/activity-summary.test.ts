import { afterEach, describe, expect, it } from "vitest";
import { ActivityQuerySchema, type ActivityDetail, type ActivityItem } from "@mbe/types";
import esMX from "../i18n/catalogs/es-MX.json";
import { localeRuntime } from "../i18n/runtime.js";
import type { VenueFormat } from "../hooks/useVenueFormat.js";
import { formatCalendarDate } from "./format.js";
import { activitySearchCodes, activitySummary } from "./activity-summary.js";

const item = (
  category: ActivityItem["category"],
  kind: string,
  detail?: ActivityDetail,
  summary = "server text"
): ActivityItem => ({
  id: "x:1",
  category,
  kind,
  occurredAt: "2026-12-25T22:45:00.000Z",
  venueId: "v",
  venueName: "V",
  actorType: "staff",
  actorId: null,
  actorName: null,
  actedVia: null,
  summary,
  ...(detail ? { detail } : {}),
});

const format = {
  locale: "en-US",
  formatCalendarDate: (d: string, o: Intl.DateTimeFormatOptions) =>
    formatCalendarDate(d, o, "en-US"),
} as unknown as VenueFormat;
const say = (entry: ActivityItem) => activitySummary(entry, localeRuntime.i18n.t, format);

describe("activitySummary", () => {
  afterEach(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it.each<[string, ActivityDetail, string]>([
    ["created", { partySize: 4, tableNumber: "12" }, "Reservation created · Party of 4 · 12"],
    ["created", {}, "Reservation created"],
    ["cancelled", { partySize: 2 }, "Reservation cancelled · Party of 2"],
    ["no_show", { partySize: 2, tableNumber: "T1" }, "Marked no-show · Party of 2 · T1"],
    ["moved", { partySize: 2, tableNumber: "T1", movedTable: true }, "Reservation moved to T1"],
    ["moved", { partySize: 2, tableNumber: "T1" }, "Reservation moved · Party of 2 · T1"],
    ["updated", { partySize: 3 }, "Reservation updated · Party of 3"],
    [
      "status_changed",
      { fromStatus: "CONFIRMED", toStatus: "NO_SHOW", tableNumber: "T1", partySize: 2 },
      "Reservation status: Confirmed → No Show · T1",
    ],
    ["status_changed", {}, "Reservation status changed"],
    [
      "deposit_transition",
      { fromStatus: "held", toStatus: "partial_refunded" },
      "Deposit: Authorized → Partially Refunded",
    ],
    [
      "deposit_transition",
      { fromStatus: "held", toStatus: "upgrade_fee_charged" },
      "Deposit: Authorized → Table upgrade fee charged",
    ],
    ["deposit_transition", { toStatus: "held" }, "Deposit updated"],
    [
      "guest_signal",
      { signal: "running-late", signalMinutes: 15, tableNumber: "T1" },
      "Guest is running 15 min late · T1",
    ],
    ["guest_signal", { signal: "running-late" }, "Guest is running late"],
    ["guest_signal", { signal: "arrived" }, "Guest says they have arrived"],
    ["guest_signal", {}, "Guest sent an update"],
    ["transition_rejected", { tableNumber: "T1" }, "Reservation change refused · T1"],
  ])("words a %s reservation event with %j", (kind, detail, expected) => {
    expect(say(item("reservation", kind, detail))).toBe(expected);
  });

  it("words a table change with the floor plan's status names", () => {
    const change = { fromStatus: "OCCUPIED", toStatus: "DIRTY" };
    expect(say(item("table", "status_changed", { ...change, tableNumber: "T4" }))).toBe(
      "T4: Seated → Needs bussing"
    );
    expect(say(item("table", "status_changed", change))).toBe("Table: Seated → Needs bussing");
  });

  it("keeps the server's text for what this build cannot word", () => {
    expect(say(item("availability", "closure", {}, "Closed patio for rain"))).toBe(
      "Closed patio for rain"
    );
    expect(say(item("reservation", "merged", {}))).toBe("server text");
    expect(
      say(item("table", "status_changed", { fromStatus: "READY", toStatus: "RESERVED" }))
    ).toBe("server text");
  });

  it("words an availability change from its facts, as the closure it was", () => {
    const change: ActivityDetail["change"] = {
      id: "chg-1",
      actorId: "s-1",
      at: "2026-12-20T18:00:00.000Z",
      kind: "closure",
      summary: "Closure saved for 2026-12-24: 14 cancelled, 0 moved, 0 kept",
      affectedFrom: "2026-12-24",
      affectedTo: "2026-12-24",
      notifiedGuests: true,
      revertedById: null,
      revertible: false,
      outcome: { cancelled: 14, moved: 0, kept: 0, closeEarly: false },
    };
    expect(say(item("availability", "closure", { change }))).toBe(
      "Closed Thu, Dec 24: 14 bookings cancelled"
    );
  });

  it("reads in the Manager's language", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    expect(
      say(item("reservation", "status_changed", { fromStatus: "CONFIRMED", toStatus: "COMPLETED" }))
    ).toBe("Estado de la reservación: Confirmada → Completada");
    expect(say(item("reservation", "created", { partySize: 4 }))).toBe(
      "Reservación creada · Grupo de 4"
    );
  });
});

describe("activitySearchCodes", () => {
  const codes = (typed: string) => activitySearchCodes(typed, localeRuntime.i18n.t).split(",");

  afterEach(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it("names the entries whose words on screen hold what was typed (#14846)", () => {
    expect(codes("refused")).toEqual(["reservation:transition_rejected"]);
    expect(codes("moved to")).toEqual(["reservation:moved"]);
    expect(codes("no-show")).toEqual(["reservation:no_show"]);
    expect(codes("authorized")).toEqual(["deposit:held"]);
    expect(codes("have arrived")).toEqual(["signal:arrived"]);
  });

  it("names the availability changes whose words hold it", () => {
    expect(codes("online booking")).toEqual(["change:tonight_pause_online"]);
    expect(codes("undone")).toEqual(["change:reverted"]);
    expect(codes("reopened")).toEqual(["change:closure_reopened", "availability:reopen"]);
    // A number that only fills a blank is not on every such entry.
    expect(codes("2")).toEqual([""]);
  });

  it("names the actor shown on an entry with no name (#15472)", () => {
    expect(codes("staff")).toEqual(["actor:staff"]);
    expect(codes("system")).toEqual(["actor:system"]);
    expect(codes("guest")).toContain("actor:guest");
  });

  it("keeps a one-letter search inside what the API accepts", () => {
    for (const letter of "aeiost") {
      const shown = activitySearchCodes(letter, localeRuntime.i18n.t);
      expect(ActivityQuerySchema.safeParse({ shown }).success).toBe(true);
    }
  });

  it("names nothing for a table or a person", () => {
    expect(activitySearchCodes("Patio 12", localeRuntime.i18n.t)).toBe("");
  });

  it("reads the reader's language, with or without accents", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    const word = esMX.activity.summary.cancelled;
    expect(codes(word.toUpperCase())).toContain("reservation:cancelled");
    expect(codes(esMX.floorPlan.tableStatus.dirty)).toContain("table:DIRTY");
  });
});
