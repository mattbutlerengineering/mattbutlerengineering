import { describe, expect, it } from "vitest";
import { validateSpec } from "../catalog.js";

const specWith = (element: Record<string, unknown>) => ({
  root: "a",
  elements: { a: { props: {}, children: [], ...element } },
});

describe("validateSpec", () => {
  it.each([
    ["an aliased prop", { type: "Text", props: { text: "Tonight" } }],
    ["a prop value off the schema", { type: "Badge", props: { children: "x", variant: "nope" } }],
    [
      "an event bound to an unknown action",
      { type: "Button", props: { children: "x" }, on: { press: { action: "madeUp" } } },
    ],
  ])("accepts %s, which the registry handles per element", (_, element) => {
    expect(validateSpec(specWith(element)).success).toBe(true);
  });

  it("rejects a component the catalog does not have", () => {
    const result = validateSpec(specWith({ type: "Nope" }));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["elements", "a", "type"]);
  });

  it("rejects props that are not an object", () => {
    expect(validateSpec(specWith({ type: "Text", props: "x" })).success).toBe(false);
  });

  it("reports only the issues that reject the spec", () => {
    const result = validateSpec({
      root: "a",
      elements: {
        a: { type: "Text", props: { text: "Tonight" }, children: ["b"] },
        b: { type: "Nope", props: {}, children: [] },
      },
    });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["elements", "b", "type"]]);
  });
});
