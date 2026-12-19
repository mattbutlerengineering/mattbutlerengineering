import { describe, expect, it, vi } from "vitest";
import { memoizeBy, memoizeByRef, typedValueMasker } from "./locale-sweep-cache.js";

describe("memoizeBy", () => {
  it("builds once per key and reuses the result", () => {
    const build = vi.fn((locale: string, scope: string | null) => ({ locale, scope }));
    const cached = memoizeBy(build, (locale, scope) => `${locale}|${scope ?? ""}`);
    const first = cached("fr-CA", "a");
    expect(cached("fr-CA", "a")).toBe(first);
    expect(cached("es-MX", "a")).not.toBe(first);
    expect(build).toHaveBeenCalledTimes(2);
  });
});

describe("typedValueMasker", () => {
  const token = "\uE000";

  it("masks whole typed values, longest first, on letter boundaries", () => {
    const mask = typedValueMasker(["Table", "Table 1"]);
    expect(mask("Table 1: Disponible", token)).toBe(`${token}: Disponible`);
    expect(mask("Tables", token)).toBe("Tables");
  });

  it("is reusable across strings", () => {
    const mask = typedValueMasker(["Lunch"]);
    expect(mask("Lunch", token)).toBe(token);
    expect(mask("Lunch menu", token)).toBe(`${token} menu`);
  });

  it("returns the text unchanged with no typed values", () => {
    expect(typedValueMasker([])("Hello", token)).toBe("Hello");
  });
});

describe("memoizeByRef", () => {
  it("builds once per object reference and reuses the result", () => {
    const build = vi.fn((items: readonly string[]) => typedValueMasker(items));
    const cached = memoizeByRef(build);
    const listA = ["Table 1", "Dinner"];
    const listB = ["Patio 1", "Dinner"];

    const first = cached(listA);
    expect(cached(listA)).toBe(first);
    expect(cached(listB)).not.toBe(first);
    expect(build).toHaveBeenCalledTimes(2);
  });
});
