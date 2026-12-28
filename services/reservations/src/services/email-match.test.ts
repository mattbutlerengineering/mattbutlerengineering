import { describe, expect, it } from "vitest";
import { sameEmail } from "./email-match.js";

describe("sameEmail (#14472)", () => {
  it("ignores letter case and leaves an ordinary address as it is", () => {
    expect(sameEmail("Ana.Ruiz+tag@example.com")).toEqual({
      equals: "Ana.Ruiz+tag@example.com",
      mode: "insensitive",
    });
  });

  it("escapes what SQL would read as a wildcard", () => {
    expect(sameEmail("a_b%c\\d@example.com").equals).toBe("a\\_b\\%c\\\\d@example.com");
  });
});
