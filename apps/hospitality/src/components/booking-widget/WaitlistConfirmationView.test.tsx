/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WaitlistConfirmationView } from "./WaitlistConfirmationView.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  PaperTicket: ({ children, stub }: any) => (
    <div data-testid="paper-ticket">
      {children}
      <div data-testid="paper-ticket-stub">{stub}</div>
    </div>
  ),
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  Text: ({ children, className }: any) => <span className={className}>{children}</span>,
  Heading: ({ children, className }: any) => <h3 className={className}>{children}</h3>,
}));

describe("WaitlistConfirmationView", () => {
  it("shows position number", () => {
    render(
      <WaitlistConfirmationView position={3} estimatedWaitMinutes={45} onNewBooking={vi.fn()} />
    );
    expect(screen.getByText(/#3/)).toBeDefined();
  });

  it("shows estimated wait time", () => {
    render(
      <WaitlistConfirmationView position={3} estimatedWaitMinutes={45} onNewBooking={vi.fn()} />
    );
    expect(screen.getByText(/45 min/)).toBeDefined();
  });

  it("shows 'estimate unavailable' instead of '0 min' when the estimate is null", () => {
    render(
      <WaitlistConfirmationView position={3} estimatedWaitMinutes={null} onNewBooking={vi.fn()} />
    );
    expect(screen.getByText(/estimate unavailable/i)).toBeDefined();
    expect(screen.queryByText(/\d+ min/)).toBeNull();
  });

  it("shows confirmation heading", () => {
    render(
      <WaitlistConfirmationView position={1} estimatedWaitMinutes={15} onNewBooking={vi.fn()} />
    );
    expect(screen.getByText(/Added to Waitlist/i)).toBeDefined();
  });

  it("calls onNewBooking when button is clicked", () => {
    const onNewBooking = vi.fn();
    render(
      <WaitlistConfirmationView
        position={2}
        estimatedWaitMinutes={30}
        onNewBooking={onNewBooking}
      />
    );
    fireEvent.click(screen.getByText(/Make a Reservation/i));
    expect(onNewBooking).toHaveBeenCalled();
  });

  it("shows SMS notification note", () => {
    render(
      <WaitlistConfirmationView position={2} estimatedWaitMinutes={30} onNewBooking={vi.fn()} />
    );
    expect(screen.getByText(/keep this page open/i)).toBeDefined();
    expect(screen.getByText(/text or email/i)).toBeDefined();
  });

  it("does not promise a text when the venue has SMS disabled", () => {
    render(
      <WaitlistConfirmationView
        position={2}
        estimatedWaitMinutes={30}
        smsEnabled={false}
        onNewBooking={vi.fn()}
      />
    );
    expect(screen.getByText(/keep this page open/i)).toBeDefined();
    expect(screen.queryByText(/text or email/i)).toBeNull();
    expect(screen.getByText(/email/i).textContent).not.toMatch(/text/i);
  });

  it("exposes a polite status live region when notified", () => {
    render(
      <WaitlistConfirmationView
        position={1}
        estimatedWaitMinutes={0}
        status="notified"
        onNewBooking={vi.fn()}
      />
    );
    const live = screen.getByRole("status");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent(/your table is ready/i);
  });

  it("prints the queue position on a ticket stub (#11273)", () => {
    render(
      <WaitlistConfirmationView position={3} estimatedWaitMinutes={45} onNewBooking={vi.fn()} />
    );
    expect(screen.getByTestId("paper-ticket-stub").textContent).toContain("#3");
    expect(screen.getByTestId("paper-ticket").textContent).toContain("45 min");
  });
});
