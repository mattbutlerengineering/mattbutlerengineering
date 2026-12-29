import { describe, expect, it } from "vitest";
import { blocksPage } from "./blocks-page.js";

describe("blocksPage", () => {
  it.each([
    ["no error", null, { id: "1" }, false],
    ["still loading", null, undefined, false],
    ["first load failed", new Error("offline"), undefined, true],
    ["refresh failed", new Error("offline"), { id: "1" }, false],
    ["refresh says it is gone", { statusCode: 404 }, { id: "1" }, true],
  ])("%s", (_name, error, data, expected) => {
    expect(blocksPage(error, data)).toBe(expected);
  });
});
