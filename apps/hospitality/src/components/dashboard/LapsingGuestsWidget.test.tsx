import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import { LapsingGuestsWidget } from "./LapsingGuestsWidget.js";
import type { LapsingGuest } from "@mbe/types";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Alert: ({ children, title }: { children?: React.ReactNode; title?: string }) => (
    <div role="alert">
      {title && <strong>{title}</strong>}
      {children}
    </div>
  ),
  Card: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <div data-testid="card">
      {title && <h2>{title}</h2>}
      {children}
    </div>
  ),
  Text: ({
    children,
    ...props
  }: {
    children?: React.ReactNode;
    color?: string;
    variant?: string;
  }) => <span {...props}>{children}</span>,
  EmptyState: ({ heading, description }: { heading?: string; description?: string }) => (
    <div>
      {heading ? <h2>{heading}</h2> : null}
      {description ? <p>{description}</p> : null}
    </div>
  ),
  Button: ({
    children,
    onClick,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    "aria-label"?: string;
    variant?: string;
    size?: string;
  }) => (
    <button onClick={onClick} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  Divider: () => <hr />,
  Toggle: ({
    label,
    checked,
    onCheckedChange,
    disabled,
  }: {
    label: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    disabled?: boolean;
  }) => (
    <label>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onCheckedChange(e.target.checked)}
      />
      {label}
    </label>
  ),
}));

const mockGuest: LapsingGuest = {
  guestId: "g-1",
  name: "Jane Doe",
  email: "jane@example.com",
  phone: null,
  communicationPreference: "both",
  canReceiveWinBack: true,
  avgFrequencyDays: 7,
  daysSinceLastVisit: 21,
  daysOverdue: 7,
};

describe("LapsingGuestsWidget", () => {
  const onSendWinBack = vi.fn();

  beforeEach(() => {
    onSendWinBack.mockClear();
  });

  it("renders empty state when no lapsing guests", () => {
    render(<LapsingGuestsWidget guests={[]} onSendWinBack={onSendWinBack} />);
    expect(screen.getByText(/no lapsing guests/i)).toBeInTheDocument();
  });

  it("renders lapsing guest name", () => {
    render(<LapsingGuestsWidget guests={[mockGuest]} onSendWinBack={onSendWinBack} />);
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
  });

  it("renders usual frequency", () => {
    render(<LapsingGuestsWidget guests={[mockGuest]} onSendWinBack={onSendWinBack} />);
    expect(screen.getByText(/every 7 day/i)).toBeInTheDocument();
  });

  it("renders days overdue", () => {
    render(<LapsingGuestsWidget guests={[mockGuest]} onSendWinBack={onSendWinBack} />);
    expect(screen.getByText(/7 day/i)).toBeInTheDocument();
  });

  it("calls onSendWinBack when button clicked", () => {
    render(<LapsingGuestsWidget guests={[mockGuest]} onSendWinBack={onSendWinBack} />);
    const btn = screen.getByRole("button", { name: /send win-back/i });
    fireEvent.click(btn);
    expect(onSendWinBack).toHaveBeenCalledWith("g-1");
  });

  it("says when a guest was last sent a win-back, or that a send was never confirmed (#15084)", () => {
    const sent = "2026-12-20T18:00:00.000Z";
    render(
      <LapsingGuestsWidget
        guests={[
          { ...mockGuest, lastWinBackAt: sent, winBackAttemptedAt: null },
          {
            ...mockGuest,
            guestId: "g-2",
            name: "Ana Ruiz",
            lastWinBackAt: sent,
            winBackAttemptedAt: "2026-12-28T18:00:00.000Z",
          },
          { ...mockGuest, guestId: "g-3", name: "Lee Park", lastWinBackAt: null },
        ]}
        onSendWinBack={onSendWinBack}
      />
    );

    const [jane, ana, lee] = screen.getAllByRole("listitem");
    expect(jane).toHaveTextContent("Win-back sent Dec 20, 2026");
    expect(ana).toHaveTextContent("Win-back tried Dec 28, 2026, not confirmed");
    expect(lee).not.toHaveTextContent(/win-back (sent|tried)/i);
  });

  it("hides win-back button when the server says the guest can't receive one (#15417)", () => {
    const guest: LapsingGuest = { ...mockGuest, canReceiveWinBack: false };
    render(<LapsingGuestsWidget guests={[guest]} onSendWinBack={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /win.?back/i })).toBeNull();
  });

  it("renders auto win-back toggle when onToggleAutoWinBack is provided and fires on change (#12879)", () => {
    const onToggle = vi.fn();
    render(
      <LapsingGuestsWidget
        guests={[mockGuest]}
        onSendWinBack={onSendWinBack}
        autoWinBackEnabled={false}
        onToggleAutoWinBack={onToggle}
      />
    );
    const toggle = screen.getByRole("switch", { name: /auto win-back/i });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("hides auto win-back toggle when onToggleAutoWinBack is omitted", () => {
    render(<LapsingGuestsWidget guests={[mockGuest]} onSendWinBack={onSendWinBack} />);
    expect(screen.queryByRole("switch", { name: /auto win-back/i })).not.toBeInTheDocument();
  });

  it("renders an error alert when autoWinBackError is set (ADR-057)", () => {
    render(
      <LapsingGuestsWidget
        guests={[mockGuest]}
        onSendWinBack={onSendWinBack}
        autoWinBackEnabled={false}
        autoWinBackError="Could not save setting"
        onToggleAutoWinBack={vi.fn()}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save setting");
  });
});
