import { describe, expect, it } from "vitest";
import { unionLiterals, unionSelectOptions } from "./union-literals.js";

describe("unionLiterals", () => {
  it("keeps quoted literals in documented order and skips undefined", () => {
    expect(unionLiterals('"success" | "warning" | "error" | "neutral" | "accent"')).toEqual([
      "success",
      "warning",
      "error",
      "neutral",
      "accent",
    ]);
    expect(unionLiterals('"sm" | "md" | "lg" | undefined')).toEqual(["sm", "md", "lg"]);
  });

  it("returns no literals for a non-union type", () => {
    expect(unionLiterals("boolean | undefined")).toEqual([]);
  });

  it("builds select options whose value and label are the literal", () => {
    expect(unionSelectOptions('"sm" | "md" | "lg"')).toEqual([
      { value: "sm", label: "sm" },
      { value: "md", label: "md" },
      { value: "lg", label: "lg" },
    ]);
  });
});
