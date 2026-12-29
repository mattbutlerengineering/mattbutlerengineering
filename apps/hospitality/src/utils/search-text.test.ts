import { describe, expect, it } from "vitest";
import { findByName, searchText } from "./search-text.js";

describe("searchText", () => {
  it.each([
    ["José Núñez", "jose nunez"],
    ["FRANÇOIS", "francois"],
    ["Jane", "jane"],
  ])("reads %s as %s", (typed, compared) => {
    expect(searchText(typed)).toBe(compared);
  });
});

describe("findByName", () => {
  const rows = [{ name: "Déjeuner" }, { name: "Dejeuner" }, { name: "Café" }];

  it.each([
    [" DEJEUNER ", "Dejeuner"],
    ["déjeuner", "Déjeuner"],
    ["cafe", "Café"],
    ["Souper", undefined],
  ])("finds %j as %j: the exact spelling, then whatever the accents", (typed, name) => {
    expect(findByName(rows, typed)?.name).toBe(name);
  });
});
