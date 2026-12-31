import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { validateSettings, RECOMMENDED_SETTINGS, SettingsStep } from "./SettingsStep.js";

describe("validateSettings", () => {
  it("allows all fields to be blank", () => {
    const errors = validateSettings({
      defaultReservationDuration: "",
      maxPartySize: "",
      advanceBookingDays: "",
    });
    expect(errors).toEqual({});
  });

  it("rejects a non-positive reservation duration", () => {
    const errors = validateSettings({
      defaultReservationDuration: "-5",
      maxPartySize: "",
      advanceBookingDays: "",
    });
    expect(errors.defaultReservationDuration).toBe("Use a whole number of minutes from 15 to 480.");
  });

  it("refuses what Booking rules refuses: a party of 0 or 2.5, a fraction or 731 days", () => {
    const party = (maxPartySize: string) =>
      validateSettings({ defaultReservationDuration: "", maxPartySize, advanceBookingDays: "" })
        .maxPartySize;
    const days = (advanceBookingDays: string) =>
      validateSettings({ defaultReservationDuration: "", maxPartySize: "", advanceBookingDays })
        .advanceBookingDays;
    expect(party("0")).toBe("Use a whole number from 1 to 100.");
    expect(party("2.5")).toBe("Use a whole number from 1 to 100.");
    expect(party("101")).toBe("Use a whole number from 1 to 100.");
    expect(days("abc")).toBe("Use a whole number of days from 0 to 730.");
    expect(days("1.5")).toBe("Use a whole number of days from 0 to 730.");
    expect(days("731")).toBe("Use a whole number of days from 0 to 730.");
  });

  it("accepts 0 days ahead, as Booking rules does: guests book today only", () => {
    const errors = validateSettings({
      defaultReservationDuration: "",
      maxPartySize: "",
      advanceBookingDays: "0",
    });
    expect(errors).toEqual({});
  });

  it("returns no errors for valid positive values", () => {
    const errors = validateSettings({
      defaultReservationDuration: "60",
      maxPartySize: "8",
      advanceBookingDays: "30",
    });
    expect(errors).toEqual({});
  });
});

describe("SettingsStep", () => {
  it("renders with the recommended defaults pre-filled", () => {
    render(<SettingsStep data={RECOMMENDED_SETTINGS} errors={{}} onChange={() => {}} />);

    expect(screen.getByLabelText(/Default Reservation Duration/i)).toHaveValue(
      Number(RECOMMENDED_SETTINGS.defaultReservationDuration)
    );
    expect(screen.getByLabelText(/Largest party online/i)).toHaveValue(
      Number(RECOMMENDED_SETTINGS.maxPartySize)
    );
    expect(screen.getByLabelText(/How far ahead guests can book/i)).toHaveValue(
      Number(RECOMMENDED_SETTINGS.advanceBookingDays)
    );
  });

  it("offers no reset while the values are the recommended ones", () => {
    render(<SettingsStep data={RECOMMENDED_SETTINGS} errors={{}} onChange={() => {}} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("resets an edited value to the recommended ones without leaving the step", async () => {
    const onChange = vi.fn();
    render(
      <SettingsStep
        data={{ ...RECOMMENDED_SETTINGS, maxPartySize: "4" }}
        errors={{}}
        onChange={onChange}
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "Reset to recommended" }));

    expect(onChange).toHaveBeenCalledWith(RECOMMENDED_SETTINGS);
  });

  it("moves focus to the first field when the reset removes its own button", async () => {
    function Form() {
      const [data, setData] = useState({ ...RECOMMENDED_SETTINGS, maxPartySize: "4" });
      return <SettingsStep data={data} errors={{}} onChange={setData} />;
    }
    render(<Form />);

    await userEvent.click(screen.getByRole("button", { name: "Reset to recommended" }));

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText(/Default Reservation Duration/i)).toHaveFocus();
  });

  it("still allows manual editing of individual fields", async () => {
    const onChange = vi.fn();
    render(<SettingsStep data={RECOMMENDED_SETTINGS} errors={{}} onChange={onChange} />);

    const maxPartyInput = screen.getByLabelText(/Largest party online/i);
    fireEvent.change(maxPartyInput, { target: { value: "4" } });

    expect(onChange).toHaveBeenLastCalledWith({
      ...RECOMMENDED_SETTINGS,
      maxPartySize: "4",
    });
  });
});
