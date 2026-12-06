import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { validateLocationTime, LocationTimeStep } from "./LocationTimeStep.js";

describe("validateLocationTime", () => {
  it("requires a timezone", () => {
    const errors = validateLocationTime({ ianaTimezone: "", currencyCode: "USD" });
    expect(errors.ianaTimezone).toBe("Timezone is required");
  });

  it("requires a currency", () => {
    const errors = validateLocationTime({ ianaTimezone: "America/New_York", currencyCode: "" });
    expect(errors.currencyCode).toBe("Currency is required");
  });

  it("returns no errors when both fields are set", () => {
    const errors = validateLocationTime({
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
    });
    expect(errors).toEqual({});
  });
});

describe("LocationTimeStep", () => {
  it("exposes the timezone and currency errors to assistive tech, not just visually", () => {
    render(
      <LocationTimeStep
        data={{ ianaTimezone: "", currencyCode: "" }}
        errors={{ ianaTimezone: "Timezone is required", currencyCode: "Currency is required" }}
        onChange={() => {}}
      />
    );

    const timezoneInput = screen.getByLabelText(/timezone/i);
    expect(timezoneInput).toHaveAttribute("aria-invalid", "true");
    const timezoneAlerts = screen.getAllByRole("alert");
    expect(timezoneAlerts.some((el) => el.textContent === "Timezone is required")).toBe(true);
    expect(timezoneInput.getAttribute("aria-describedby")).toContain(
      timezoneAlerts.find((el) => el.textContent === "Timezone is required")!.id
    );

    const currencyTrigger = screen.getByLabelText(/currency/i);
    expect(currencyTrigger).toHaveAttribute("aria-invalid", "true");
    expect(timezoneAlerts.some((el) => el.textContent === "Currency is required")).toBe(true);
  });

  it("renders no alert when there are no errors", () => {
    render(
      <LocationTimeStep
        data={{ ianaTimezone: "America/New_York", currencyCode: "USD" }}
        errors={{}}
        onChange={() => {}}
      />
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
