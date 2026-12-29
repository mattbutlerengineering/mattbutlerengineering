import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { validateLocationTime, LocationTimeStep } from "./LocationTimeStep.js";

describe("validateLocationTime", () => {
  it("requires a timezone", () => {
    const errors = validateLocationTime({ ianaTimezone: "", currencyCode: "USD" });
    expect(errors.ianaTimezone).toBe("Time zone is required");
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
        errors={{ ianaTimezone: "Time zone is required", currencyCode: "Currency is required" }}
        onChange={() => {}}
      />
    );

    const timezoneInput = screen.getByLabelText(/time zone/i);
    expect(timezoneInput).toHaveAttribute("aria-invalid", "true");
    const timezoneAlerts = screen.getAllByRole("alert");
    expect(timezoneAlerts.some((el) => el.textContent === "Time zone is required")).toBe(true);
    expect(timezoneInput.getAttribute("aria-describedby")).toContain(
      timezoneAlerts.find((el) => el.textContent === "Time zone is required")!.id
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

  // #11967-adjacent: Autocomplete is a free-text field (packages/rialto/src/components/Autocomplete/Autocomplete.tsx
  // doc comment: "also accepts free text"). It only commits a new `ianaTimezone` on `onSelect`, so typed
  // text that never resolves to a suggestion is left showing in the box while the committed value (here,
  // the venue's real timezone) is untouched — the operator sees no error and has no sign their edit didn't
  // take, yet every booking time shown afterward uses the stale zone.
  it("reverts the box to the saved zone on blur when the typed text was never selected", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <LocationTimeStep
        data={{ ianaTimezone: "America/New_York", currencyCode: "USD" }}
        errors={{}}
        onChange={onChange}
      />
    );

    const timezoneInput = screen.getByLabelText(/time zone/i);
    expect(timezoneInput).toHaveValue("Eastern Time (America/New York)");

    await user.clear(timezoneInput);
    await user.type(timezoneInput, "NYC");
    await user.tab();

    expect(timezoneInput).toHaveValue("Eastern Time (America/New York)");
  });

  // #14771: Autocomplete matches a substring of the label, and IANA ids spell spaces as "_".
  it.each([
    ["New York", /New York/],
    ["Los Angeles", /Los Angeles/],
    ["Ho Chi Minh", /Ho Chi Minh/],
    ["America/New_York", /New York/],
  ])("finds the zone when the operator types %s", async (city, option) => {
    const user = userEvent.setup();
    render(
      <LocationTimeStep
        data={{ ianaTimezone: "", currencyCode: "USD" }}
        errors={{}}
        onChange={() => {}}
      />
    );

    await user.type(screen.getByLabelText(/time zone/i), city);

    expect(screen.getByRole("option", { name: option })).toBeInTheDocument();
  });

  it("never shows an underscore in any offered zone, which a typed space cannot match", async () => {
    const user = userEvent.setup();
    render(
      <LocationTimeStep
        data={{ ianaTimezone: "", currencyCode: "USD" }}
        errors={{}}
        onChange={() => {}}
      />
    );

    await user.type(screen.getByLabelText(/time zone/i), "/");

    const labels = screen.getAllByRole("option").map((option) => option.textContent);
    expect(labels.length).toBeGreaterThan(50);
    expect(labels.filter((label) => label?.includes("_"))).toEqual([]);
  });
});
