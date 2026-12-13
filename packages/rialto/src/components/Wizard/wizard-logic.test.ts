import { describe, it, expect } from "vitest";
import {
  pruneValues,
  resolveStepId,
  validateStep,
  visibleSteps,
  type WizardErrors,
  type WizardStep,
} from "./wizard-logic";

const Noop = () => null;

const steps: WizardStep[] = [
  { id: "party", title: "Party", fields: ["partySize"], component: Noop },
  {
    id: "room",
    title: "Room",
    fields: ["room"],
    component: Noop,
    when: (v) => Number(v.partySize) >= 8,
  },
  {
    id: "menu",
    title: "Menu",
    fields: ["menu"],
    component: Noop,
    when: (v) => v.room === "private",
  },
  { id: "contact", title: "Contact", fields: ["email"], component: Noop },
];

describe("visibleSteps", () => {
  it("hides steps whose when() is false and keeps steps without one", () => {
    expect(visibleSteps(steps, { partySize: 2 }).map((s) => s.id)).toEqual(["party", "contact"]);
    expect(visibleSteps(steps, { partySize: 10 }).map((s) => s.id)).toEqual([
      "party",
      "room",
      "contact",
    ]);
    expect(visibleSteps(steps, { partySize: 10, room: "private" }).map((s) => s.id)).toEqual([
      "party",
      "room",
      "menu",
      "contact",
    ]);
  });
});

describe("pruneValues", () => {
  it("drops values owned only by hidden steps, cascading through dependents", () => {
    const pruned = pruneValues(steps, {
      partySize: 2,
      room: "private",
      menu: "tasting",
      email: "a@b.co",
    });
    expect(pruned).toEqual({ partySize: 2, email: "a@b.co" });
  });

  it("keeps values that no step owns and returns the same object when nothing changes", () => {
    const values = { partySize: 10, venueId: "v1" };
    expect(pruneValues(steps, values)).toBe(values);
  });

  it("does not mutate its input", () => {
    const values = { partySize: 2, room: "private" };
    pruneValues(steps, values);
    expect(values).toEqual({ partySize: 2, room: "private" });
  });
});

describe("validateStep", () => {
  it("returns no errors without a schema or validate", () => {
    expect(validateStep(steps[0]!, {})).toEqual({});
  });

  it("maps schema issues to field errors, first message per field", () => {
    const step: WizardStep = {
      ...steps[3]!,
      schema: {
        safeParse: () => ({
          success: false as const,
          error: {
            issues: [
              { path: ["email"], message: "Enter an email" },
              { path: ["email"], message: "second" },
            ],
          },
        }),
      },
    };
    expect(validateStep(step, {})).toEqual({ email: "Enter an email" });
  });

  it("passes only the step's own fields to the schema", () => {
    let seen: unknown;
    const step: WizardStep = {
      ...steps[3]!,
      schema: {
        safeParse: (v) => {
          seen = v;
          return { success: true as const };
        },
      },
    };
    validateStep(step, { email: "a", partySize: 2 });
    expect(seen).toEqual({ email: "a" });
  });

  it("uses validate() when given", () => {
    const step: WizardStep = {
      ...steps[3]!,
      validate: (v): WizardErrors => (v.email ? {} : { email: "Required" }),
    };
    expect(validateStep(step, {})).toEqual({ email: "Required" });
    expect(validateStep(step, { email: "x" })).toEqual({});
  });
});

describe("resolveStepId", () => {
  it("keeps a visible step", () => {
    expect(resolveStepId(steps, { partySize: 10 }, "room")).toBe("room");
  });

  it("moves to the next visible step at or after a hidden one", () => {
    expect(resolveStepId(steps, { partySize: 2 }, "room")).toBe("contact");
  });

  it("falls back to the previous visible step, then the first", () => {
    const tail: WizardStep[] = [steps[0]!, { ...steps[3]!, when: () => false }];
    expect(resolveStepId(tail, {}, "contact")).toBe("party");
    expect(resolveStepId(steps, {}, null)).toBe("party");
  });
});
