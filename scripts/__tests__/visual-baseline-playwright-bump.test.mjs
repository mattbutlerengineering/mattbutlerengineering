// #14925: Playwright brings the browser that draws the visual baselines. A bump
// that did not re-capture them on `main` left the next PR red on 22 pictures it
// had not changed (#14908). The catalog pins Playwright exactly, so every bump
// edits `pnpm-workspace.yaml`, and that file triggers each app suite on `main`.
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const workflow = (name) => load(read(`.github/workflows/${name}`));

const { catalog } = load(read("pnpm-workspace.yaml"));

describe("a Playwright bump re-captures the visual baselines (#14925)", () => {
  it.each(["playwright", "@playwright/test"])("pins %s to an exact version", (name) => {
    expect(catalog[name]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("keeps both packages on one version", () => {
    expect(catalog["@playwright/test"]).toBe(catalog.playwright);
  });

  it.each(["apps-visual.yml", "rialto-web-e2e.yml"])("%s runs on main for it", (name) => {
    expect(workflow(name).on.push.paths).toContain("pnpm-workspace.yaml");
  });

  // rialto's own suite watches the lockfile, which every bump also changes.
  it("rialto-visual.yml runs on main for it", () => {
    expect(workflow("rialto-visual.yml").on.push.paths).toContain("pnpm-lock.yaml");
  });

  it("apps-visual.yml then selects both apps", () => {
    const step = workflow("apps-visual.yml").jobs.changes.steps.find((s) => s.id === "filter");
    const filters = load(step.with.filters);
    expect(filters.marketing.flat()).toContain("pnpm-workspace.yaml");
    expect(filters.hospitality.flat()).toContain("pnpm-workspace.yaml");
  });
});
