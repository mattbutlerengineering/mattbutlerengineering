import { fireEvent, render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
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

  it("shows structured HoverCard preview metadata when hovered and omits duplicate title", async () => {
    render(
      <SourceChip
        n={1}
        label="Reservation for Avery Chen"
        href="/reservations/42"
        preview={{
          title: "Avery Chen",
          subtitle: "Fri 7:00 PM · Party of 4",
          badge: "Confirmed",
          details: [{ label: "Table", value: "T12" }],
        }}
      />
    );
    const link = screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" });
    expect(link).not.toHaveAttribute("title");
    fireEvent.mouseEnter(link);
    const dialog = await screen.findByRole("dialog", { name: "Preview" });
    expect(dialog).toHaveTextContent("Avery Chen");
    expect(dialog).toHaveTextContent("Fri 7:00 PM · Party of 4");
    expect(dialog).toHaveTextContent("Confirmed");
    expect(dialog).toHaveTextContent("T12");
  });

  it("fires onHighlightRecord on hover/focus and clears on leave/blur", () => {
    const onHighlight = vi.fn();
    render(
      <SourceChip
        n={1}
        label="Reservation for Avery Chen"
        href="/reservations/42"
        recordRef={{ kind: "reservation", id: "42" }}
        onHighlightRecord={onHighlight}
      />
    );
    const link = screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" });
    fireEvent.mouseEnter(link);
    expect(onHighlight).toHaveBeenLastCalledWith({ kind: "reservation", id: "42" });
    fireEvent.mouseLeave(link);
    expect(onHighlight).toHaveBeenLastCalledWith(null);
    fireEvent.focus(link);
    expect(onHighlight).toHaveBeenLastCalledWith({ kind: "reservation", id: "42" });
    fireEvent.blur(link);
    expect(onHighlight).toHaveBeenLastCalledWith(null);
  });

  it("does not warn of invalid DOM nesting when a preview opens inside a paragraph", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <p>
        <SourceChip
          n={1}
          label="Reservation for Avery Chen"
          href="/reservations/42"
          preview={{
            title: "Avery Chen",
            subtitle: "Fri 7:00 PM · Party of 4",
            details: [{ label: "Table", value: "T12" }],
          }}
        />
      </p>
    );
    const link = screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" });
    fireEvent.mouseEnter(link);
    await screen.findByRole("dialog", { name: "Preview" });
    const nestingWarnings = error.mock.calls.filter((call) =>
      String(call[0]).includes("cannot be a descendant of")
    );
    expect(nestingWarnings).toEqual([]);
    error.mockRestore();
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
