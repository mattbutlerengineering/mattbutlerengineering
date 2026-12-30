import { describe, expect, it } from "vitest";
import { sameGuestName } from "./guest-name.js";

describe("sameGuestName", () => {
  it.each([
    ["Ana García", " ana  garcia ", true],
    ["Pat O'Brien", "Pat O’Brien", true],
    ["Jean-Paul", "Jean Paul", true],
    ["Ana", "Bob", false],
    ["Ana Silva", "Ana", false],
  ])("compares %j with %j", (a, b, same) => {
    expect(sameGuestName(a, b)).toBe(same);
  });
});
