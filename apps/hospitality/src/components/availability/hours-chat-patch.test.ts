import { describe, it, expect } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import type { QuickSetupDraft, ServiceDraft } from "./quick-setup-draft.js";
import { emptyService } from "./quick-setup-draft.js";
import {
  applyHoursServicePatch,
  hoursDraftSummary,
  parseDays,
  weekdayLabel,
} from "./hours-chat-patch.js";

const service = (id: string, name: string, over: Partial<ServiceDraft> = {}): ServiceDraft => ({
  ...emptyService(id),
  name,
  opens: "17:00",
  lastSeating: "21:30",
  closes: "22:00",
  ...over,
});

const ctx = {
  t: defaultT,
  newId: () => "new-1",
  weekdayName: (d: number) => weekdayLabel(d, "en-US"),
};
const WEEKDAYS = [2, 3, 4, 5, 6];
const ONE: QuickSetupDraft = { services: [service("s1", "Dinner")], days: WEEKDAYS };
const TWO: QuickSetupDraft = {
  services: [
    service("s1", "Lunch", { opens: "11:30", lastSeating: "13:30", closes: "14:30" }),
    service("s2", "Dinner"),
  ],
  days: WEEKDAYS,
};

describe("parseDays", () => {
  it("reads day names as stored weekday indexes and refuses an unknown one", () => {
    expect(parseDays("mon,sat")).toEqual([1, 6]);
    expect(parseDays("mon,funday")).toBeNull();
  });
});

describe("applyHoursServicePatch", () => {
  it("changes the only service when the patch names none", () => {
    const out = applyHoursServicePatch(ONE, { closes: "23:00" }, ctx);
    expect(out.ok && out.draft.services[0]!.closes).toBe("23:00");
    expect(ONE.services[0]!.closes).toBe("22:00");
  });

  it("targets a service by name, ignoring case and padding", () => {
    const out = applyHoursServicePatch(TWO, { service: " lunch ", opens: "11:00" }, ctx);
    expect(out.ok && out.draft.services.map((s) => s.opens)).toEqual(["11:00", "17:00"]);
  });

  it("targets a service whose name differs only by accents (#14766)", () => {
    const french = {
      ...TWO,
      services: [{ ...TWO.services[0]!, name: "Déjeuner" }, TWO.services[1]!],
    };
    const out = applyHoursServicePatch(french, { service: "dejeuner", opens: "11:00" }, ctx);
    expect(out.ok && out.draft.services.map((s) => s.opens)).toEqual(["11:00", "17:00"]);
  });

  it("refuses to guess which service when there are several and the patch names none", () => {
    const out = applyHoursServicePatch(TWO, { closes: "23:00" }, ctx);
    expect(out).toEqual({
      ok: false,
      errors: { service: expect.stringMatching(/which service/i) },
    });
  });

  it("adds a service when the name is new", () => {
    const out = applyHoursServicePatch(
      TWO,
      { service: "Brunch", opens: "09:00", closes: "12:00", days: "sun,mon" },
      ctx
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const brunch = out.draft.services[2]!;
    expect(brunch).toMatchObject({ id: "new-1", name: "Brunch", opens: "09:00", days: [0, 1] });
    expect(out.draft.services).toHaveLength(3);
  });

  // A new schedule opens on one blank service: appending beside it would leave a nameless,
  // timeless row that the form's Save then refuses.
  it("names the blank service a new schedule opens on, instead of adding one beside it", () => {
    const blank: QuickSetupDraft = { services: [emptyService("s0")], days: [] };
    const out = applyHoursServicePatch(
      blank,
      { service: "Dinner", opens: "17:00", closes: "23:00", days: "fri,sat" },
      ctx
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.draft.services).toHaveLength(1);
    expect(out.draft.services[0]).toMatchObject({ id: "s0", name: "Dinner", opens: "17:00" });
    expect(out.draft.days).toEqual([5, 6]);
  });

  it("adds beside an unnamed service that already has times", () => {
    const timed: QuickSetupDraft = { services: [service("s0", "")], days: WEEKDAYS };
    const out = applyHoursServicePatch(timed, { service: "Brunch" }, ctx);
    expect(out.ok && out.draft.services).toHaveLength(2);
  });

  it("gives a NEW service its own days and leaves an existing one on the shared days", () => {
    const out = applyHoursServicePatch(
      ONE,
      { service: "Brunch", opens: "09:00", closes: "12:00", days: "sun" },
      ctx
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.draft.days).toEqual(WEEKDAYS);
    expect(out.draft.services[0]!.days).toBeNull();
    expect(out.draft.services[1]!.days).toEqual([0]);
  });

  it("sets the shared days when the only service follows them", () => {
    const out = applyHoursServicePatch(ONE, { days: "tue,wed" }, ctx);
    expect(out.ok && out.draft.days).toEqual([2, 3]);
    expect(out.ok && out.draft.services[0]!.days).toBeNull();
  });

  it("gives one of several services its own days and leaves the shared days alone", () => {
    const out = applyHoursServicePatch(TWO, { service: "Dinner", days: "fri,sat" }, ctx);
    expect(out.ok && out.draft.services[1]!.days).toEqual([5, 6]);
    expect(out.ok && out.draft.days).toEqual(WEEKDAYS);
  });

  it.each([
    [{ opens: "5pm" }, "opens"],
    [{ days: "weekdays" }, "days"],
    [{ service: "x".repeat(41) }, "service"],
  ])("refuses a value that is not offered: %j", (fields, key) => {
    const out = applyHoursServicePatch(ONE, fields, ctx);
    expect(!out.ok && Object.keys(out.errors)).toContain(key);
  });

  it("refuses hours the page would flag, naming the field", () => {
    const out = applyHoursServicePatch(ONE, { opens: "23:00", closes: "22:00" }, ctx);
    expect(out.ok).toBe(false);
  });

  it("does not blame the patch for another service's trouble", () => {
    const broken: QuickSetupDraft = {
      ...TWO,
      services: [
        service("s1", "L".repeat(41), { opens: "11:30", lastSeating: "13:30", closes: "14:30" }),
        TWO.services[1]!,
      ],
    };
    const out = applyHoursServicePatch(broken, { service: "Dinner", closes: "23:00" }, ctx);
    expect(out.ok).toBe(true);
  });
});

describe("hoursDraftSummary", () => {
  it("lists each service with its times and days, short enough for the request", () => {
    const text = hoursDraftSummary(TWO);
    expect(text).toContain("Lunch 11:30-14:30");
    expect(text).toContain("Dinner 17:00-22:00");
    expect(text).toContain("tue,wed,thu,fri,sat");
    expect(text.length).toBeLessThanOrEqual(200);
  });
});
