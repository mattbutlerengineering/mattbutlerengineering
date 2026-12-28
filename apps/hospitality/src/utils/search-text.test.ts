import { describe, expect, it } from "vitest";
import { searchText } from "./search-text.js";

describe("searchText", () => {
  it.each([
    ["José Núñez", "jose nunez"],
    ["FRANÇOIS", "francois"],
    ["Jane", "jane"],
  ])("reads %s as %s", (typed, compared) => {
    expect(searchText(typed)).toBe(compared);
  });
});
