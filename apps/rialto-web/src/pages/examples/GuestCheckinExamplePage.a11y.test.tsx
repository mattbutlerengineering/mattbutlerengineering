/**
 * Arrival (and photo-match) validation errors must be associated with the
 * switch: aria-invalid on the control and aria-describedby pointing at the
 * error text. A blocked Continue still leaves focus on that button.
 *
 * These tests import the real Rialto package (no mock) so a Toggle that
 * dropped error/hint wiring would fail here.
 */
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { GuestCheckinExamplePage } from "./GuestCheckinExamplePage.js";

function renderPage() {
  return render(
    <RialtoProvider>
      <GuestCheckinExamplePage />
    </RialtoProvider>
  );
}

function describedText(control: HTMLElement): string {
  const ids = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

describe("GuestCheckinExamplePage — switch error association", () => {
  it("leaves the arrival switch valid before a failed submit", () => {
    renderPage();
    const arrival = screen.getByRole("switch", { name: /confirm the guest has arrived/i });
    expect(arrival).not.toHaveAttribute("aria-invalid", "true");
  });

  it("associates the arrival error with the switch after Continue", async () => {
    const user = userEvent.setup();
    renderPage();
    const continueButton = screen.getByRole("button", { name: /continue/i });
    continueButton.focus();
    await user.keyboard("{Enter}");

    const arrival = screen.getByRole("switch", { name: /confirm the guest has arrived/i });
    expect(arrival).toHaveAttribute("aria-invalid", "true");
    expect(describedText(arrival)).toContain("Confirm the guest has arrived to continue.");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Confirm the guest has arrived to continue."
    );
    expect(continueButton).toHaveFocus();
  });

  it("associates the photo-match error with its switch after Continue", () => {
    renderPage();
    fireEvent.click(screen.getByRole("switch", { name: /confirm the guest has arrived/i }));
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    const photo = screen.getByRole("switch", { name: /photo matches the guest/i });
    expect(photo).toHaveAttribute("aria-invalid", "true");
    expect(describedText(photo)).toContain("Confirm the photo matches the guest.");
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual(
      expect.arrayContaining(["Confirm the photo matches the guest."])
    );
  });
});
