import { describe, expect, it } from "vitest";
import { phoneSearchForms } from "./phone-search.js";

describe("phoneSearchForms", () => {
  it.each([
    ["(415) 555-0188", ["4155550188"]],
    ["07700 900123", ["7700900123"]],
    ["0044 7700 900123", ["447700900123"]],
    ["+44 (0)7700 900123", ["4407700900123", "447700900123"]],
    ["0789", ["0789"]],
    ["78", []],
    ["José", []],
    ["sam1987@gmail.com", []],
    ["sam1987", []],
    ["José 1987", []],
    ["\u202A+44 7700 900123\u202C", ["447700900123"]],
  ])("reads %j as %j", (typed, forms) => {
    expect(phoneSearchForms(typed)).toEqual(forms);
  });
});
