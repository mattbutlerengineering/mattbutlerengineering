import { createRef } from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { enGB } from "../../i18n/locales/en-GB";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";
import { AgentMark, type AgentMarkState } from "./AgentMark";

const ALL_STATES: readonly AgentMarkState[] = [
  "idle",
  "thinking",
  "working",
  "streaming",
  "awaiting",
  "incognito",
];

describe("AgentMark", () => {
  it("exposes displayName", () => {
    expect(AgentMark.displayName).toBe("AgentMark");
  });

  it("forwards ref to the root span", () => {
    const ref = createRef<HTMLSpanElement>();
    render(<AgentMark ref={ref} state="idle" />);
    expect(ref.current).toBeInstanceOf(HTMLSpanElement);
  });

  it.each(ALL_STATES)("renders state=%s with accessible label and data-state", (state) => {
    render(<AgentMark state={state} />);
    const mark = screen.getByRole("img");
    expect(mark).toHaveAttribute("data-state", state);
    expect(mark).toHaveAccessibleName();
  });

  it("defaults to idle state and md size", () => {
    render(<AgentMark />);
    const mark = screen.getByRole("img");
    expect(mark).toHaveAttribute("data-state", "idle");
    expect(mark).toHaveAttribute("data-size", "md");
    expect(mark).toHaveAccessibleName("Ready");
  });

  it("supports sm, md, and lg sizes", () => {
    const { rerender } = render(<AgentMark size="sm" />);
    expect(screen.getByRole("img")).toHaveAttribute("data-size", "sm");
    rerender(<AgentMark size="lg" />);
    expect(screen.getByRole("img")).toHaveAttribute("data-size", "lg");
  });

  it("uses label override when provided", () => {
    render(<AgentMark state="thinking" label="Checking floor plan" />);
    expect(screen.getByRole("img", { name: "Checking floor plan" })).toBeInTheDocument();
  });

  it("hides itself from assistive technology when decorative", () => {
    const { container } = render(<AgentMark state="working" decorative />);
    const mark = container.firstElementChild;
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("localizes state labels across en-GB, es-MX, and fr-CA", () => {
    const cases = [
      { locale: enGB, code: "en-GB", expected: "Needs confirmation" },
      { locale: esMX, code: "es-MX", expected: "Por confirmar" },
      { locale: frCA, code: "fr-CA", expected: "À confirmer" },
    ];
    for (const { locale, code, expected } of cases) {
      const { unmount } = render(
        <RialtoLocaleProvider locale={code} messages={locale}>
          <AgentMark state="awaiting" />
        </RialtoLocaleProvider>
      );
      expect(screen.getByRole("img", { name: expected })).toBeInTheDocument();
      unmount();
    }
  });

  it("handles rapid state transitions cleanly", () => {
    const sequence: readonly AgentMarkState[] = ["idle", "thinking", "awaiting", "idle"];
    const { rerender } = render(<AgentMark state={sequence[0]} />);
    for (const next of sequence.slice(1)) {
      rerender(<AgentMark state={next} />);
      expect(screen.getByRole("img")).toHaveAttribute("data-state", next);
    }
  });

  it("passes axe across all 6 states", async () => {
    for (const state of ALL_STATES) {
      const { container, unmount } = render(<AgentMark state={state} />);
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
      unmount();
    }
  });
});
