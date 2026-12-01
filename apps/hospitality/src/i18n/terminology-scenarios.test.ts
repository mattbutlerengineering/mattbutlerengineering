import { describe, it, expect } from "vitest";
import enUS from "./catalogs/en-US.json";
import esMX from "./catalogs/es-MX.json";
import frCA from "./catalogs/fr-CA.json";
import { TERM_RELATIONS } from "./terminology.js";
import { TERM_SCENARIOS } from "./terminology-scenarios.js";

describe("TERM_SCENARIOS (#10765)", () => {
  it("has 4 to 5 scenarios", () => {
    expect(TERM_SCENARIOS.length).toBeGreaterThanOrEqual(4);
    expect(TERM_SCENARIOS.length).toBeLessThanOrEqual(5);
  });

  it("maps every step to a real relation in TERM_RELATIONS", () => {
    for (const scenario of TERM_SCENARIOS) {
      expect(scenario.steps.length, scenario.id).toBeGreaterThan(0);
      for (const step of scenario.steps) {
        const found = TERM_RELATIONS.some(
          (r) => r.from === step.from && r.label === step.label && r.to === step.to
        );
        expect(found, `${scenario.id}: ${step.from} ${step.label} ${step.to}`).toBe(true);
      }
    }
  });

  it.each([
    ["en-US", enUS],
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ] as const)("has a title and a caption per step in %s", (_tag, catalog) => {
    const scenarios = (
      catalog.terminology.diagram as unknown as {
        scenarios: Record<string, Record<string, string>>;
      }
    ).scenarios;
    for (const scenario of TERM_SCENARIOS) {
      const entry = scenarios[scenario.id];
      expect(entry?.title, scenario.id).toBeTruthy();
      scenario.steps.forEach((_, i) => {
        expect(entry?.[`step${i + 1}`], `${scenario.id} step ${i + 1}`).toBeTruthy();
      });
    }
  });
});
