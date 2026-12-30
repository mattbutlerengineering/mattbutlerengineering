/**
 * Date-step validation errors must be associated with the Check-in and
 * Check-out fields, matching the hospitality booking form: aria-invalid on
 * the control and aria-describedby pointing at the error text.
 *
 * These tests import the real Rialto package (no mock) so a DatePicker that
 * dropped error/hint wiring would fail here.
 */
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { BookingWizardExamplePage } from "./BookingWizardExamplePage.js";

function renderPage() {
  return render(
    <RialtoProvider>
      <BookingWizardExamplePage />
    </RialtoProvider>
  );
}

function clickContinue() {
  fireEvent.click(screen.getByRole("button", { name: /continue/i }));
}

function describedText(control: HTMLElement): string {
  const ids = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

describe("BookingWizardExamplePage — date field error association", () => {
  it("leaves Check-in and Check-out valid before a failed submit", () => {
    renderPage();
    const checkIn = screen.getByRole("combobox", { name: "Check-in" });
    const checkOut = screen.getByRole("combobox", { name: "Check-out" });
    expect(checkIn).not.toHaveAttribute("aria-invalid", "true");
    expect(checkOut).not.toHaveAttribute("aria-invalid", "true");
  });

  it("associates empty-date errors with Check-in and Check-out after Continue", () => {
    renderPage();
    clickContinue();

    const checkIn = screen.getByRole("combobox", { name: "Check-in" });
    const checkOut = screen.getByRole("combobox", { name: "Check-out" });

    expect(checkIn).toHaveAttribute("aria-invalid", "true");
    expect(checkOut).toHaveAttribute("aria-invalid", "true");
    expect(describedText(checkIn)).toContain("Choose a check-in date.");
    expect(describedText(checkOut)).toContain("Choose a check-out date.");
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual(
      expect.arrayContaining(["Choose a check-in date.", "Choose a check-out date."])
    );
  });
});
