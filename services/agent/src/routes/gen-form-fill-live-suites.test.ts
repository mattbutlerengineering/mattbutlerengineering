import { describe, it, expect } from "vitest";
import { loadFormFillSuites } from "./gen-form-fill-live-suites.js";
import { FORM_NAMES, formFillDraftKeys, proposeFormPatch } from "./gen-form-fill-tools.js";

// The live score is opt-in, so this is what keeps its inputs loadable and honest in CI.
describe("loadFormFillSuites", () => {
  it("loads ten phrasings for every form the route can fill", async () => {
    const { today, suites } = await loadFormFillSuites();

    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(suites.map((s) => s.form).sort()).toEqual([...FORM_NAMES].sort());
    for (const { fixtures } of suites) expect(fixtures).toHaveLength(10);
  });

  it("expects only patches and drafts the route accepts", async () => {
    const { suites } = await loadFormFillSuites();

    for (const { form, draft, fixtures } of suites) {
      for (const { expected } of fixtures) {
        expect(proposeFormPatch({ form, data: expected })).toMatchObject({ ok: true });
      }
      for (const key of Object.keys(draft)) expect(formFillDraftKeys(form)).toContain(key);
    }
  });
});
