import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { describe, it, expect } from "vitest";
import { SourceChip } from "./SourceChip";
import { isSafeSourceHref } from "./safe-href";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { frCA } from "../../i18n/locales/fr-CA";

describe("SourceChip", () => {
  it("is a link named for the record it opens", () => {
    render(<SourceChip n={1} label="Reservation for Avery Chen" href="/reservations/42" />);
    const link = screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" });
    expect(link).toHaveAttribute("href", "/reservations/42");
    expect(link).toHaveTextContent("1");
  });

  it("accepts an https link", () => {
    render(<SourceChip n={2} label="Menu" href="https://example.com/menu" />);
    expect(screen.getByRole("link", { name: "Source 2: Menu" })).toHaveAttribute(
      "href",
      "https://example.com/menu"
    );
  });

  it.each(["javascript:alert(1)", "http://example.com", "//evil.test/x", "data:text/html,hi"])(
    "renders %s as a non-link chip",
    (href) => {
      render(<SourceChip n={1} label="Record" href={href} />);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByText("Source 1: Record")).toBeInTheDocument();
    }
  );

  it("renders a non-link chip with no href", () => {
    render(<SourceChip n={3} label="Guest note" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Source 3: Guest note")).toBeInTheDocument();
  });

  it("forwards ref and className to the chip", () => {
    const ref = { current: null as HTMLElement | null };
    render(<SourceChip ref={ref} n={1} label="X" href="/x" className="mine" />);
    expect(ref.current?.tagName).toBe("A");
    expect(ref.current?.className).toMatch(/mine/);
  });

  it("is localized", () => {
    render(
      <RialtoLocaleProvider locale="fr-CA" messages={frCA}>
        <SourceChip n={1} label="Réservation" href="/r/1" />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("link", { name: "Source 1 : Réservation" })).toBeInTheDocument();
  });

  it("has no axe violations as a link or a plain chip", async () => {
    const { container } = render(
      <p>
        <SourceChip n={1} label="A" href="/a" />
        <SourceChip n={2} label="B" />
      </p>
    );
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});

describe("isSafeSourceHref", () => {
  it("allows same-origin relative paths and https only", () => {
    expect(isSafeSourceHref("/a/b?c=1")).toBe(true);
    expect(isSafeSourceHref("https://x.test/a")).toBe(true);
    expect(isSafeSourceHref("//x.test")).toBe(false);
    expect(isSafeSourceHref("/\\x.test")).toBe(false);
    expect(isSafeSourceHref("a/b")).toBe(false);
    expect(isSafeSourceHref("http://x.test")).toBe(false);
    expect(isSafeSourceHref("")).toBe(false);
    expect(isSafeSourceHref(undefined)).toBe(false);
  });
});
