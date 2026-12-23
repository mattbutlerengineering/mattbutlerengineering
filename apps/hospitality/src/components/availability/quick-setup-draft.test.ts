import { describe, it, expect } from "vitest";
import { validateConfigV2 } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { DEMO_WEEK_CONFIG } from "../../utils/demo-week.fixture.js";
import { EVERY_DAY, demoDraft, draftBlock, draftService } from "./quick-setup-demo.fixture.js";
import {
  addBlock,
  applyPreset,
  autoLastSeating,
  draftFromConfig,
  draftFromLegacyHours,
  draftToChanges,
  draftToConfig,
  draftToLegacyHours,
  emptyDraft,
  emptyService,
  replaceService,
  setBlockDays,
  setServiceDays,
  setServiceTime,
  setSharedDays,
  toggleBlockDay,
  toggleDayIn,
  validateQuickSetupHours,
  WEEKDAY_SHORTCUT,
  WEEK_DISPLAY_ORDER,
  type QuickSetupDraft,
  type ServiceDraft,
} from "./quick-setup-draft.js";
import { validateDraft } from "./quick-setup-validate.js";

function counter() {
  let n = 0;
  return () => `id-${++n}`;
}

function dinnerWeekdays(): QuickSetupDraft {
  const base = emptyDraft("s1");
  const [service] = base.services;
  return {
    services: [applyPreset(service!, "dinner", "Dinner")],
    days: WEEKDAY_SHORTCUT,
  };
}

describe("quick setup draft (V2)", () => {
  it("starts with one empty service and no days", () => {
    const draft = emptyDraft("s1");
    expect(draft.days).toEqual([]);
    expect(draft.services).toEqual([
      {
        id: "s1",
        name: "",
        opens: null,
        lastSeating: null,
        closes: null,
        lastSeatingLinked: true,
        days: null,
        blocks: [],
      },
    ]);
  });

  it("fills last seating 45 minutes before close and keeps it linked", () => {
    const draft = dinnerWeekdays();
    expect(draft.services[0]).toMatchObject({
      opens: "17:00",
      closes: "22:00",
      lastSeating: "21:15",
    });
    const later = setServiceTime(draft.services[0]!, "closes", "23:00");
    expect(later.lastSeating).toBe("22:15");
  });

  it("stops following close once last seating is edited", () => {
    const edited = setServiceTime(dinnerWeekdays().services[0]!, "lastSeating", "21:00");
    expect(edited.lastSeatingLinked).toBe(false);
    expect(setServiceTime(edited, "closes", "23:00").lastSeating).toBe("21:00");
  });

  it("toggles a day on and off", () => {
    const on = toggleDayIn(emptyDraft("s1").days, 6);
    expect(on).toEqual([6]);
    expect(toggleDayIn(on, 6)).toEqual([]);
  });

  it("drops a block's days when the service's days narrow", () => {
    const dinner = draftService("dinner", "Dinner", ["17:00", "21:00", "23:00"], {
      days: EVERY_DAY,
      blocks: [draftBlock("late", [5, 6], ["17:00", "22:00", "00:00"])],
    });
    expect(setServiceDays(dinner, [1, 2, 3, 4, 5], EVERY_DAY).blocks[0]?.days).toEqual([5]);
    expect(setServiceDays(dinner, null, [1, 2, 3, 4, 5]).blocks[0]?.days).toEqual([5]);
  });

  it("drops block days off shared days for services following them", () => {
    const follows = draftService("a", "A", ["17:00", "21:00", "23:00"], {
      blocks: [draftBlock("b", [5, 6], ["17:00", "22:00", "00:00"])],
    });
    const next = setSharedDays({ days: EVERY_DAY, services: [follows] }, [1, 2, 3, 4, 5]);
    expect(next.days).toEqual([1, 2, 3, 4, 5]);
    expect(next.services[0]?.blocks[0]?.days).toEqual([5]);
  });

  it("adds a block with the service's hours and toggles block days", () => {
    const dinner = draftService("dinner", "Dinner", ["17:00", "21:00", "23:00"]);
    expect(addBlock(dinner, "late").blocks).toEqual([
      {
        id: "late",
        days: [],
        opens: "17:00",
        lastSeating: "21:00",
        closes: "23:00",
        lastSeatingLinked: false,
      },
    ]);
    const twoBlocks = draftService("dinner", "Dinner", ["17:00", "21:00", "23:00"], {
      blocks: [
        draftBlock("one", [5], ["17:00", "22:00", "00:00"]),
        draftBlock("two", [6], ["17:00", "22:00", "00:30"]),
      ],
    });
    const claim = toggleBlockDay(twoBlocks, "two", 5);
    expect(claim.moved).toBe(true);
    expect(claim.removed.map((b) => b.id)).toEqual(["one"]);
  });

  it("builds a valid V2 config with explicit weekday rows", () => {
    const config = draftToConfig(dinnerWeekdays(), counter());
    expect(validateConfigV2(config)).toEqual([]);
    expect(config.weeklySchedules[0]).toMatchObject({ isDefault: true });
    expect(config.weeklyScheduleServices.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5]);
  });

  it("writes new rows against an empty stored V2 config", () => {
    const stored: AvailabilityConfigV2 = {
      venueServices: [],
      weeklySchedules: [],
      weeklyScheduleServices: [],
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    };
    const changes = draftToChanges(dinnerWeekdays(), stored, counter());
    expect(changes.upsert.weeklySchedules).toHaveLength(1);
    expect(changes.upsert.venueServices?.[0]).toMatchObject({ name: "Dinner", position: 0 });
    expect(changes.upsert.weeklyScheduleServices).toHaveLength(5);
    expect(changes.remove).toEqual({ weeklyScheduleServices: [] });
  });

  it("reuses a stored default schedule and same-named service, clearing its old rows", () => {
    const stored: AvailabilityConfigV2 = {
      venueServices: [{ id: "vs-dinner", name: "dinner", position: 0 }],
      weeklySchedules: [{ id: "reg", name: "Regular week", isDefault: true }],
      weeklyScheduleServices: [
        {
          id: "old-ss",
          weeklyScheduleId: "reg",
          venueServiceId: "vs-dinner",
          weekday: 1,
          opensAt: 0,
          lastSeatingAt: 10,
          closesAt: 20,
          seating: { version: 1, interval: 15 },
          bookingTypes: [],
        },
      ],
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    };
    const changes = draftToChanges(dinnerWeekdays(), stored, counter());
    expect(changes.upsert.weeklySchedules?.[0]?.id).toBe("reg");
    expect(changes.upsert.venueServices).toEqual([]);
    expect(changes.upsert.weeklyScheduleServices?.[0]?.venueServiceId).toBe("vs-dinner");
    expect(changes.remove).toEqual({ weeklyScheduleServices: ["old-ss"] });
  });

  it("round-trips demoDraft through draftFromConfig", () => {
    const draft = demoDraft();
    const round = draftFromConfig(draftToConfig(draft, counter()), counter());
    expect(round.services.map((s) => s.name)).toEqual(["Lunch", "Dinner", "Brunch"]);
    const dinner = round.services.find((s) => s.name === "Dinner");
    expect(dinner?.days).toEqual([2, 3, 4, 5, 6, 0]);
    expect(dinner?.blocks).toHaveLength(1);
    expect(DEMO_WEEK_CONFIG.weeklyScheduleServices.length).toBeGreaterThan(0);
  });

  it("projects legacy wizard hours and seeds back", () => {
    const hours = draftToLegacyHours(dinnerWeekdays());
    expect(hours.monday).toEqual({ open: "17:00", close: "22:00" });
    expect(validateQuickSetupHours(hours)).toBeNull();
    expect(validateQuickSetupHours({})?.global).toBe("At least one day must be open");
    const seeded = draftFromLegacyHours(hours, "s9");
    expect(seeded.days).toEqual([1, 2, 3, 4, 5]);
  });

  it("treats a close earlier than opening as past midnight", () => {
    const late = applyPreset(emptyDraft("s1").services[0]!, "late", "Late");
    const full = { services: [late], days: WEEK_DISPLAY_ORDER };
    expect(validateDraft(full)).toEqual([]);
    const config = draftToConfig(full, counter());
    expect(config.weeklyScheduleServices[0]).toMatchObject({
      opensAt: 1320,
      lastSeatingAt: 1455,
      closesAt: 1500,
    });
    expect(autoLastSeating("01:00", "22:00")).toBe("00:15");
  });

  it("preserves per-service pacing through draftToChanges", () => {
    const dinner = (extra: Partial<ServiceDraft> = {}): QuickSetupDraft => ({
      days: EVERY_DAY,
      services: [draftService("s1", "Dinner", ["17:00", "21:00", "22:00"], extra)],
    });
    const stored = draftToConfig(
      dinner({ pacing: { covers: "24", windowMinutes: 15 } }),
      counter()
    );
    const draft = draftFromConfig(stored, counter());
    expect(draft.services[0]?.pacing).toEqual({ covers: "24", windowMinutes: 15 });
    const saved = draftToChanges(draft, stored, counter());
    expect(saved.upsert?.weeklyScheduleServices?.[0]?.rules).toEqual({
      version: 1,
      pacing: { covers: 24, windowMinutes: 15 },
    });
  });

  it("flags validation issues cleanly", () => {
    const issues = validateDraft(emptyDraft("s1"));
    expect(issues.map((i) => `${i.field}:${i.code}`)).toEqual([
      "name:name_required",
      "opens:time_required",
      "lastSeating:time_required",
      "closes:time_required",
      "days:days_required",
    ]);
    const draft = dinnerWeekdays();
    const bad = replaceService(draft, setServiceTime(draft.services[0]!, "lastSeating", "22:30"));
    expect(validateDraft(bad)).toEqual([
      { serviceId: "s1", field: "lastSeating", code: "last_seating_after_close" },
    ]);
    expect(setBlockDays(emptyService("x"), "b", [5], [1, 2]).moved).toBe(false);
  });
});
