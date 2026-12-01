import { describe, it, expect } from "vitest";
import { endTimeError, partySizeError } from "./edit-reservation-rules.js";

// A key-echoing translator: the verdict is the message key the drawer would show.
const t = ((key: string) => key) as never;

describe("endTimeError", () => {
  it("accepts an end after the start", () => {
    expect(endTimeError("19:00", "20:00", t)).toBe(true);
  });

  it("rejects an end before the start with the form's own message", () => {
    expect(endTimeError("19:00", "18:00", t)).toBe("timeline.edit.endAfterStart");
  });

  it("rejects an end equal to the start", () => {
    expect(endTimeError("19:00", "19:00", t)).toBe("timeline.edit.endAfterStart");
  });

  it("asks for a time when the end is empty", () => {
    expect(endTimeError("19:00", "", t)).toBe("timeline.edit.timesRequired");
  });
});

describe("partySizeError", () => {
  it.each(["0", "2.5", "", "4abc"])("rejects %j", (value) => {
    expect(partySizeError(value, t)).toBe("timeline.edit.partySizePositive");
  });

  it("accepts 6", () => {
    expect(partySizeError("6", t)).toBe(true);
  });
});
