import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import type { BookingRulesForm } from "./booking-rules.js";
import {
  createBookingRulesChatAdapter,
  type BookingRulesBindings,
} from "./booking-rules-chat-adapter.js";

const FORM: BookingRulesForm = {
  daysAhead: "30",
  noticeHours: "",
  largestParty: "",
  bookingLength: "",
  pacingCovers: "",
  pacingMinutes: "",
};

function setup(form: BookingRulesForm = FORM) {
  const setForm = vi.fn();
  const bindings: BookingRulesBindings = { form, t: defaultT, setForm };
  const adapter = createBookingRulesChatAdapter(bindings);
  const validate = (data: Record<string, string>) =>
    adapter.validate({ form: "bookingRules", data }, { draft: adapter.draftOf() });
  return { adapter, setForm, validate };
}

describe("booking rules chat adapter", () => {
  it("reads the form as flat strings, hand edits included", () => {
    expect(setup().adapter.draftOf()).toEqual(FORM);
  });

  it("applies in-range whole numbers and an empty string that clears a rule", async () => {
    const { validate } = setup();
    expect(await validate({ noticeHours: "2", daysAhead: "" })).toEqual({
      kind: "applied",
      data: { noticeHours: "2", daysAhead: "" },
    });
  });

  it.each([
    ["daysAhead", "731", "Use a whole number of days from 0 to 730."],
    ["largestParty", "0", "Use a whole number from 1 to 100."],
    ["noticeHours", "2.5", "Use a whole number of hours from 0 to 720."],
    ["pacingMinutes", "4", "Use a whole number of minutes from 5 to 240."],
  ])("rejects %s = %s with the page's own message", async (field, value, message) => {
    const { validate } = setup();
    expect(await validate({ [field]: value })).toEqual({
      kind: "rejected",
      errors: { [field]: message },
    });
  });

  it("rejects a pacing window that has no cover cap, naming the cap", async () => {
    const { validate } = setup();
    expect(await validate({ pacingMinutes: "30" })).toEqual({
      kind: "rejected",
      errors: { pacingCovers: "Set a cap to use a window." },
    });
  });

  it("accepts a window when the patch brings the cap", async () => {
    const { validate } = setup();
    expect((await validate({ pacingCovers: "20", pacingMinutes: "30" })).kind).toBe("applied");
  });

  it("does not blame the patch for a field the staff member typed badly by hand", async () => {
    const { validate } = setup({ ...FORM, largestParty: "500" });
    expect((await validate({ noticeHours: "2" })).kind).toBe("applied");
  });

  it("commits by merging into the newest form, leaving other fields alone", () => {
    const { adapter, setForm } = setup();
    adapter.commit({ noticeHours: "2" });
    const update = setForm.mock.calls[0]![0] as (f: BookingRulesForm) => BookingRulesForm;
    const typedMeanwhile = { ...FORM, daysAhead: "45" };
    expect(update(typedMeanwhile)).toEqual({ ...typedMeanwhile, noticeHours: "2" });
    expect(typedMeanwhile.noticeHours).toBe("");
  });
});
