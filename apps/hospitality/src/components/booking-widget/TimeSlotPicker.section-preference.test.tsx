import type { ButtonHTMLAttributes, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TimeSlotPicker } from "./TimeSlotPicker.js";
import type { PublicSection, TimeSlot } from "@mbe/types";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({
    children,
    size,
    variant,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) => (
    <button data-size={size} data-variant={variant} {...props}>
      {children}
    </button>
  ),
  Heading: ({
    children,
    className,
    level = 2,
  }: {
    children?: ReactNode;
    className?: string;
    level?: number;
  }) => {
    const Tag = `h${level}` as "h2";
    return <Tag className={className}>{children}</Tag>;
  },
  Text: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <span className={className}>{children}</span>
  ),
  Alert: ({
    children,
    variant,
    actions,
    title,
  }: {
    children?: ReactNode;
    variant?: string;
    actions?: ReactNode;
    title?: string;
  }) => (
    <div data-testid="alert" data-variant={variant}>
      {title && <p>{title}</p>}
      {children}
      {actions}
    </div>
  ),
  PaperLoader: (props: { "aria-label"?: string }) => (
    <div role="img" aria-label={props["aria-label"]} />
  ),
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading?: ReactNode;
    description?: ReactNode;
    action?: ReactNode;
  }) => (
    <div data-testid="empty-state">
      <span>{heading}</span>
      <span>{description}</span>
      {action}
    </div>
  ),
}));

const SECTIONS: PublicSection[] = [
  { id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 },
  { id: "sec-main", name: "Main Dining", color: "#4a6fa5", sortOrder: 1 },
];

const SLOTS: TimeSlot[] = [{ time: "2026-05-20T18:00:00Z", available: true }];

const baseProps = {
  slots: SLOTS,
  selectedSlot: null,
  isLoading: false,
  error: null,
  onSelectSlot: vi.fn(),
  onBack: vi.fn(),
  date: "2026-05-20",
  partySize: 2,
  venueTimezone: "UTC",
};

describe("TimeSlotPicker section preference (#10485)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-20T10:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("hides the section selector when no guest-selectable sections exist", () => {
    render(<TimeSlotPicker {...baseProps} sections={[]} onSelectSection={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Any section" })).toBeNull();
  });

  it("renders Any section as default and notifies onSelectSection when a section is chosen", () => {
    const onSelectSection = vi.fn();
    render(
      <TimeSlotPicker
        {...baseProps}
        sections={SECTIONS}
        selectedSectionId={null}
        onSelectSection={onSelectSection}
      />
    );

    const anyBtn = screen.getByRole("button", { name: "Any section" });
    expect(anyBtn.getAttribute("aria-pressed")).toBe("true");

    const patioBtn = screen.getByRole("button", { name: "Patio" });
    expect(patioBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(patioBtn);
    expect(onSelectSection).toHaveBeenCalledWith("sec-patio");
  });

  // The experiences are listed above this component, so "no times" would deny them (#15169).
  it("says there are no other times when the section only has experiences left", () => {
    render(
      <TimeSlotPicker
        {...baseProps}
        slots={[
          {
            time: "2026-05-20T18:00:00Z",
            available: true,
            experience: { id: "golden-1", name: "Golden Hour", end: "2026-05-20T19:00:00Z" },
          },
        ]}
        sections={SECTIONS}
        selectedSectionId="sec-patio"
        onSelectSection={vi.fn()}
      />
    );

    expect(screen.getByText("No other available times in Patio")).toBeDefined();
    expect(screen.queryByText("No available times in Patio")).toBeNull();
  });

  it("offers a one-tap Any section button when the selected section has no available times", () => {
    const onSelectSection = vi.fn();
    render(
      <TimeSlotPicker
        {...baseProps}
        slots={[]}
        sections={SECTIONS}
        selectedSectionId="sec-patio"
        onSelectSection={onSelectSection}
      />
    );

    expect(screen.getByText("No available times in Patio")).toBeDefined();
    const emptyState = screen.getByTestId("empty-state");
    const resetBtn = emptyState.querySelector("button");
    expect(resetBtn?.textContent).toBe("Any section");
    fireEvent.click(resetBtn!);
    expect(onSelectSection).toHaveBeenCalledWith(null);
  });
});
