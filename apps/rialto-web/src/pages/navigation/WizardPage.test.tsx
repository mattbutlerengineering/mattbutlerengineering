import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { STEPS } from "./WizardPage.js";

vi.mock("@mattbutlerengineering/rialto", () => {
  const Passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { Input: () => <input />, Wizard: Passthrough };
});

vi.mock("../components/ComponentPageLayout", () => ({
  ComponentPageLayout: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Section: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../components/PropsTable", () => ({ PropsTable: () => <table /> }));

const visible = (values: Record<string, unknown>) =>
  STEPS.filter((s) => (s.when ? s.when(values) : true));

describe("WizardPage example steps", () => {
  it("shows at least four steps when the private room step is skipped", () => {
    expect(visible({ partySize: "2" }).length).toBeGreaterThanOrEqual(4);
  });

  it("adds the conditional room step for parties of 8 or more", () => {
    const small = visible({ partySize: "2" }).map((s) => s.id);
    const large = visible({ partySize: "8" }).map((s) => s.id);
    expect(small).not.toContain("room");
    expect(large).toContain("room");
    expect(large.length).toBe(small.length + 1);
  });
});
