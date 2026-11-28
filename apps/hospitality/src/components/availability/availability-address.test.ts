import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  availabilityPath,
  dialogSearch,
  isBookingRulesPage,
  isHistoryPage,
  isTodaysPage,
  legacyRedirect,
  parseAvailabilityEntry,
  readAvailabilityAddress,
  type AvailabilityTarget,
  type CloseTarget,
} from "./availability-address.js";

/**
 * The routes of `availability` in `main.tsx` that render a view: the hub at the index, booking
 * rules and History over the hub, today's page at `calendar` and regular hours. An address outside this list leads to the
 * Not Found page.
 */
const MOUNTED: readonly string[] = [
  "/availability",
  "/availability/booking-rules",
  "/availability/calendar",
  "/availability/closures",
  "/availability/floor-plans",
  "/availability/floor-plans/fp-1",
  "/availability/floor-plans/a%20b%2Fc",
  "/availability/history",
  "/availability/hours",
  "/availability/seasonal",
  "/availability/seasonal/compare",
  "/availability/seasonal/new",
  "/availability/seasonal/sch-1",
  "/availability/special-dates",
];
const pathOf = (address: string): string => address.split("?")[0] ?? "";

describe("availabilityPath", () => {
  // The hub, booking rules, History and regular hours have their own addresses. Every other view
  // is not built yet and resolves to today's page.
  const cases: readonly (readonly [AvailabilityTarget, string])[] = [
    [{ view: "hub" }, "/availability"],
    [{ view: "hours" }, "/availability/hours"],
    [{ view: "hours", service: "svc-dinner" }, "/availability/hours?service=svc-dinner"],
    [{ view: "seasonal" }, "/availability/seasonal"],
    [{ view: "seasonal", from: "setup" }, "/availability/seasonal?from=setup"],
    [{ view: "seasonal", screen: "new", copy: "sch-1" }, "/availability/seasonal/new?copy=sch-1"],
    [{ view: "seasonal", screen: "new" }, "/availability/seasonal/new"],
    [{ view: "seasonal", screen: "edit", scheduleId: "sch-1" }, "/availability/seasonal/sch-1"],
    [{ view: "seasonal", screen: "compare" }, "/availability/seasonal/compare"],
    [{ view: "specialDates" }, "/availability/special-dates"],
    [{ view: "closures" }, "/availability/closures"],
    [{ view: "closures", from: "setup" }, "/availability/closures?from=setup"],
    [{ view: "calendar" }, "/availability/calendar?tab=calendar"],
    [
      { view: "calendar", calendarView: "week", date: "2026-12-24" },
      "/availability/calendar?date=2026-12-24",
    ],
    [{ view: "bookingRules" }, "/availability/booking-rules"],
    [{ view: "history" }, "/availability/history"],
    [{ view: "floorPlans" }, "/availability/floor-plans"],
    [{ view: "floorPlans", floorPlanId: "fp-1" }, "/availability/floor-plans/fp-1"],
    [{ view: "floorPlans", floorPlanId: "a b/c" }, "/availability/floor-plans/a%20b%2Fc"],
    // The Availability map is retired (#10032): its old target lands on the hub.
    [{ view: "map" }, "/availability"],
  ];

  it.each(cases)("resolves %o to %s", (target, path) => {
    expect(availabilityPath(target)).toBe(path);
  });

  it.each(cases)("resolves %o to a route that is mounted", (target) => {
    expect(MOUNTED).toContain(pathOf(availabilityPath(target)));
  });

  it("covers every view", () => {
    const views = new Set(cases.map(([target]) => target.view));
    expect([...views].sort()).toEqual(
      [
        "bookingRules",
        "calendar",
        "closures",
        "floorPlans",
        "history",
        "hours",
        "hub",
        "map",
        "seasonal",
        "specialDates",
      ].sort()
    );
  });

  it("encodes the schedule id an edit address names", () => {
    expect(availabilityPath({ view: "seasonal", screen: "edit", scheduleId: "a b/c" })).toBe(
      "/availability/seasonal/a%20b%2Fc"
    );
  });

  it("carries from=setup last", () => {
    expect(availabilityPath({ view: "hub", from: "setup" })).toBe("/availability?from=setup");
    expect(availabilityPath({ view: "bookingRules", from: "setup" })).toBe(
      "/availability/booking-rules?from=setup"
    );
    expect(availabilityPath({ view: "seasonal", screen: "new", from: "setup" })).toBe(
      "/availability/seasonal/new?from=setup"
    );
    expect(availabilityPath({ view: "history", from: "setup" })).toBe(
      "/availability/history?from=setup"
    );
    expect(availabilityPath({ view: "calendar", date: "2026-12-24", from: "setup" })).toBe(
      "/availability/calendar?date=2026-12-24&from=setup"
    );
    expect(availabilityPath({ view: "hours", service: "svc-1", from: "setup" })).toBe(
      "/availability/hours?service=svc-1&from=setup"
    );
  });

  it("names regular hours' service, and nothing it does not read", () => {
    expect(availabilityPath({ view: "hours", service: "a b&c" })).toBe(
      "/availability/hours?service=a+b%26c"
    );
    expect(availabilityPath({ view: "hours", service: "" })).toBe("/availability/hours");
  });

  it("drops a calendar date that is not a real day", () => {
    for (const date of ["2026-02-30", "24/12/2026", ""]) {
      expect(availabilityPath({ view: "calendar", date })).toBe(
        "/availability/calendar?tab=calendar"
      );
    }
  });

  it("opens a section's Close dialog over the hub, which the layout hosts (C2.4)", () => {
    expect(
      availabilityPath({
        view: "hub",
        close: { kind: "section", sectionId: "a b&c" },
        from: "setup",
      })
    ).toBe("/availability?close=section:a+b%26c&from=setup");
  });

  it("carries a close target or the pause flag on every view, before from=setup", () => {
    expect(availabilityPath({ view: "calendar", close: { kind: "tonight" } })).toBe(
      "/availability/calendar?tab=calendar&close=tonight"
    );
    expect(availabilityPath({ view: "hub", pause: true, from: "setup" })).toBe(
      "/availability?pause=1&from=setup"
    );
    expect(
      availabilityPath({ view: "bookingRules", close: { kind: "section", sectionId: "sec-1" } })
    ).toBe("/availability/booking-rules?close=section:sec-1");
    expect(availabilityPath({ view: "history", pause: true, from: "setup" })).toBe(
      "/availability/history?pause=1&from=setup"
    );
    expect(
      availabilityPath({
        view: "hours",
        service: "svc-1",
        close: { kind: "tonight" },
        from: "setup",
      })
    ).toBe("/availability/hours?service=svc-1&close=tonight&from=setup");
    expect(
      availabilityPath({ view: "calendar", date: "2026-12-24", close: { kind: "tonight" } })
    ).toBe("/availability/calendar?date=2026-12-24&close=tonight");
    // One dialog at a time: a close target wins over the pause flag.
    expect(availabilityPath({ view: "hub", close: { kind: "venue" }, pause: true })).toBe(
      "/availability?close=venue"
    );
  });

  it.each<CloseTarget>([
    { kind: "venue" },
    { kind: "tonight" },
    { kind: "date", date: "2026-12-26" },
    { kind: "range", from: "2027-01-04", to: "2027-01-10" },
    { kind: "dates", dates: ["2026-12-24", "2026-12-31"] },
    { kind: "section", sectionId: "sec-bar" },
  ])("reads back the close target %o it writes", (close) => {
    const path = availabilityPath({ view: "hub", close });
    expect(readAvailabilityAddress({ search: path.slice(path.indexOf("?")) }).close).toEqual(close);
  });

  it("never answers an address the index would redirect again", () => {
    // The index redirects whatever `legacyRedirect` answers; an answer it redirects would loop.
    for (const search of ["?closeSection=sec-1", "?closeSection=sec-1&from=setup"]) {
      const next = legacyRedirect(search) ?? "";
      expect(pathOf(next)).toBe("/availability");
      expect(legacyRedirect(next.slice(next.indexOf("?")))).toBeNull();
    }
  });
});

describe("dialogSearch", () => {
  it("adds a close target or the pause flag and keeps every other param", () => {
    expect(
      dialogSearch("?tab=calendar&from=setup", { close: { kind: "date", date: "2026-12-26" } })
    ).toBe("?tab=calendar&from=setup&close=2026-12-26");
    expect(dialogSearch("", { pause: true })).toBe("?pause=1");
  });

  it("replaces a dialog already named, so two never stack", () => {
    expect(dialogSearch("?close=tonight&x=1", { pause: true })).toBe("?x=1&pause=1");
    expect(dialogSearch("?pause=1", { close: { kind: "venue" } })).toBe("?close=venue");
  });

  it("removes both, and leaves an empty search empty", () => {
    expect(dialogSearch("?close=venue&pause=1&from=setup", null)).toBe("?from=setup");
    expect(dialogSearch("?close=venue", null)).toBe("");
  });
});

describe("isTodaysPage", () => {
  // The router matches a path whatever its case, so this must too.
  it.each(["/availability/calendar", "/availability/calendar/", "/Availability/Calendar"])(
    "is true for %s",
    (pathname) => {
      expect(isTodaysPage(pathname)).toBe(true);
    }
  );

  it.each(["/availability", "/availability/hours", "/availability/calendar/2026-10-30"])(
    "is false for %s",
    (pathname) => {
      expect(isTodaysPage(pathname)).toBe(false);
    }
  );
});

describe("isBookingRulesPage", () => {
  it.each([
    "/availability/booking-rules",
    "/availability/booking-rules/",
    "/Availability/Booking-Rules",
  ])("is true for %s", (pathname) => {
    expect(isBookingRulesPage(pathname)).toBe(true);
  });

  it.each(["/availability", "/availability/calendar", "/booking-rules"])(
    "is false for %s",
    (pathname) => {
      expect(isBookingRulesPage(pathname)).toBe(false);
    }
  );
});

describe("isHistoryPage", () => {
  it.each(["/availability/history", "/availability/history/", "/Availability/History"])(
    "is true for %s",
    (pathname) => {
      expect(isHistoryPage(pathname)).toBe(true);
    }
  );

  it.each(["/availability", "/availability/booking-rules", "/history"])(
    "is false for %s",
    (pathname) => {
      expect(isHistoryPage(pathname)).toBe(false);
    }
  );
});

describe("readAvailabilityAddress", () => {
  const read = (search: string) => readAvailabilityAddress({ search });
  const none = { close: null, pause: false, from: null };

  it("reads nothing from an empty or unrelated search", () => {
    expect(read("")).toEqual(none);
    expect(read("?tab=special&x=1")).toEqual(none);
  });

  it("reads each kind of close target", () => {
    expect(read("?close=venue").close).toEqual({ kind: "venue" });
    expect(read("?close=tonight").close).toEqual({ kind: "tonight" });
    expect(read("?close=2026-12-24").close).toEqual({ kind: "date", date: "2026-12-24" });
    expect(read("?close=2026-12-24..2026-12-26").close).toEqual({
      kind: "range",
      from: "2026-12-24",
      to: "2026-12-26",
    });
    expect(read("?close=dates:2026-12-24,2026-12-31").close).toEqual({
      kind: "dates",
      dates: ["2026-12-24", "2026-12-31"],
    });
    expect(read(`?close=${encodeURIComponent("section:a b&c")}`).close).toEqual({
      kind: "section",
      sectionId: "a b&c",
    });
  });

  it.each([
    "nonsense",
    "",
    "2026-13-01",
    "2026-02-30",
    "2026-12-24..",
    "2026-12-26..2026-12-24",
    "2026-12-24..tomorrow",
    "dates:",
    "dates:2026-12-24,nope",
    "section:",
    "%E0%A4%A",
  ])("reads the unparseable close target %j as no dialog", (value) => {
    expect(read(`?close=${value}`).close).toBeNull();
  });

  it("reads a same-day range as that one date", () => {
    expect(read("?close=2026-12-24..2026-12-24").close).toEqual({
      kind: "date",
      date: "2026-12-24",
    });
  });

  it("reads several dates once each and in order, and one date left as that date", () => {
    expect(read("?close=dates:2026-12-31,2026-12-24,2026-12-31").close).toEqual({
      kind: "dates",
      dates: ["2026-12-24", "2026-12-31"],
    });
    expect(read("?close=dates:2026-12-24,2026-12-24").close).toEqual({
      kind: "date",
      date: "2026-12-24",
    });
  });

  it("reads 20 dates, and reads 21 dates as no dialog", () => {
    const dates = Array.from({ length: 21 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
    expect(read(`?close=dates:${dates.slice(0, 20).join(",")}`).close).toEqual({
      kind: "dates",
      dates: dates.slice(0, 20),
    });
    expect(read(`?close=dates:${dates.join(",")}`).close).toBeNull();
  });

  it("reads the pause flag only from pause=1", () => {
    expect(read("?pause=1").pause).toBe(true);
    expect(read("?pause=true").pause).toBe(false);
    expect(read("?pause=").pause).toBe(false);
  });

  it("reads from=setup and ignores any other from", () => {
    expect(read("?from=setup").from).toBe("setup");
    expect(read("?from=elsewhere").from).toBeNull();
  });

  it("keeps the valid fields when another is garbage", () => {
    expect(read("?close=nope&pause=1&from=setup")).toEqual({
      close: null,
      pause: true,
      from: "setup",
    });
  });
});

describe("legacyRedirect", () => {
  // architecture.md "Old addresses", as staged: each old address names a view, and lands where
  // `availabilityPath` puts that view today. Final address in the comment beside each row.
  // `/setup/hours` is a route of its own in the route table.
  const rows: readonly (readonly [string, string])[] = [
    ["?tab=schedules", "/availability/hours"], // final
    ["?tab=calendar", "/availability/calendar?tab=calendar"], // /availability/calendar
    ["?tab=special", "/availability/special-dates"], // final
    ["?action=addSchedule", "/availability/seasonal/new"], // final
    ["?closeSection=sec-bar", "/availability?close=section:sec-bar"], // final (C2.4)
  ];

  it.each(rows)("sends %s to %s", (old, next) => {
    expect(legacyRedirect(old)).toBe(next);
  });

  it.each(rows)("carries from=setup from %s", (old, next) => {
    const joiner = next.includes("?") ? "&" : "?";
    expect(legacyRedirect(`${old}&from=setup`)).toBe(`${next}${joiner}from=setup`);
  });

  it.each(rows)("sends %s to a route that is mounted", (old) => {
    expect(MOUNTED).toContain(pathOf(legacyRedirect(old) ?? ""));
  });

  it.each(rows)("sends %s where the view it names lives today", (old, next) => {
    const views: Readonly<Record<string, AvailabilityTarget>> = {
      "?tab=schedules": { view: "hours" },
      "?tab=calendar": { view: "calendar" },
      "?tab=special": { view: "specialDates" },
      "?action=addSchedule": { view: "seasonal", screen: "new" },
      "?closeSection=sec-bar": { view: "hub", close: { kind: "section", sectionId: "sec-bar" } },
    };
    expect(availabilityPath(views[old] ?? { view: "hub" })).toBe(next);
  });

  it("produces a section the layout reads back as a close target", () => {
    const next = legacyRedirect("?closeSection=a%20b%26c") ?? "";
    expect(readAvailabilityAddress({ search: next.slice(next.indexOf("?")) }).close).toEqual({
      kind: "section",
      sectionId: "a b&c",
    });
  });

  it("combines a tab, an action and a section", () => {
    expect(legacyRedirect("?tab=special&closeSection=sec-1&from=setup")).toBe(
      "/availability/special-dates?close=section:sec-1&from=setup"
    );
    expect(legacyRedirect("?tab=schedules&action=addSchedule")).toBe("/availability/seasonal/new");
  });

  it("is null when the search holds no old param", () => {
    expect(legacyRedirect("")).toBeNull();
    expect(legacyRedirect("?from=setup")).toBeNull();
    expect(legacyRedirect("?close=tonight&pause=1")).toBeNull();
    expect(legacyRedirect("?tab=nope&action=deleteEverything&closeSection=")).toBeNull();
  });
});

// Read by today's page until the route table replaces it (ported from availability-entry.test.ts).
describe("parseAvailabilityEntry", () => {
  it("accepts a valid tab, closeSection, action and from", () => {
    expect(
      parseAvailabilityEntry("?tab=schedules&closeSection=sec-1&action=addSchedule&from=setup")
    ).toEqual({ tab: "schedules", closeSection: "sec-1", action: "addSchedule", from: "setup" });
  });

  it("accepts each tab value", () => {
    for (const tab of ["calendar", "special", "schedules"] as const) {
      expect(parseAvailabilityEntry(`tab=${tab}`).tab).toBe(tab);
    }
  });

  it("ignores invalid and unknown values without throwing", () => {
    expect(parseAvailabilityEntry("?tab=nope&closeSection=&from=elsewhere&x=1")).toEqual({});
    expect(parseAvailabilityEntry("")).toEqual({});
    expect(parseAvailabilityEntry("?tab=schedules&tab=special")).toEqual({ tab: "schedules" });
    expect(parseAvailabilityEntry("?action=deleteEverything&tab=special")).toEqual({
      tab: "special",
    });
    expect(parseAvailabilityEntry("?action=")).toEqual({});
  });

  it("reads a date that is a real day, and ignores any other", () => {
    expect(parseAvailabilityEntry("?tab=calendar&date=2026-12-24")).toEqual({
      tab: "calendar",
      date: "2026-12-24",
    });
    for (const date of ["2026-02-30", "2026-12-24T00:00", "tomorrow", ""]) {
      expect(parseAvailabilityEntry(`?tab=calendar&date=${date}`)).toEqual({ tab: "calendar" });
    }
  });

  // The date names the calendar by itself: C2.6's Accept line is `/availability/calendar?date=`.
  it("reads back the date a calendar target carries", () => {
    const path = availabilityPath({ view: "calendar", date: "2027-01-02" });
    expect(parseAvailabilityEntry(path.slice(path.indexOf("?")))).toEqual({ date: "2027-01-02" });
  });

  it("keeps the valid params when others are garbage", () => {
    expect(parseAvailabilityEntry("?tab=special&from=%E0%A4%A")).toEqual({ tab: "special" });
  });

  it("accepts URLSearchParams", () => {
    expect(parseAvailabilityEntry(new URLSearchParams({ from: "setup" }))).toEqual({
      from: "setup",
    });
  });

  it("reads back what availabilityPath builds; a section's Close is no longer an entry", () => {
    const path = availabilityPath({
      view: "seasonal",
      screen: "new",
      close: { kind: "section", sectionId: "a b&c" },
      from: "setup",
    });
    expect(parseAvailabilityEntry(path.slice(path.indexOf("?")))).toEqual({ from: "setup" });
  });
});

describe("the address module is the only place an Availability address is written", () => {
  const SRC = join(import.meta.dirname, "..", "..");
  const sourceFiles = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });

  it("no other source file holds the path as a string", () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => !file.endsWith("availability-address.ts"))
      .filter((file) => /["'`]\/availability/.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
