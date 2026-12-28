import { describe, expect, it } from "vitest";
import { firstNameOf } from "./first-name.js";

describe("firstNameOf", () => {
  it.each([
    ["Ada Lovelace", "Ada"],
    ["Ada", "Ada"],
    [" Ada Lovelace", "Ada"],
    ["Ada\u00a0Lovelace", "Ada"],
    ["  ", null],
    ["", null],
    [null, null],
    [undefined, null],
  ])("reads %j as %j", (name, expected) => {
    expect(firstNameOf(name)).toBe(expected);
  });
});
