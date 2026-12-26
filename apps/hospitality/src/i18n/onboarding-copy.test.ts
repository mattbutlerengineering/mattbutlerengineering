import { describe, it, expect } from "vitest";
import enUS from "./catalogs/en-US.json" with { type: "json" };
import esMX from "./catalogs/es-MX.json" with { type: "json" };
import frCA from "./catalogs/fr-CA.json" with { type: "json" };

function strings(node: unknown): string[] {
  if (typeof node === "string") return [node];
  return Object.values(node as Record<string, unknown>).flatMap(strings);
}

describe("venue setup copy (#13968)", () => {
  it.each([
    ["en-US", enUS],
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ])("%s uses no internal terms", (_tag, catalog) => {
    expect(strings(catalog.onboarding).filter((text) => /slug|\bIANA\b/i.test(text))).toEqual([]);
  });
});
