import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  BasicInfoStep,
  validateBasicInfo,
  isValidSlug,
  type BasicInfoData,
} from "./BasicInfoStep.js";
import { appUrl } from "../../lib/host-brand.js";

describe("isValidSlug", () => {
  it("accepts lowercase alphanumeric with hyphens", () => {
    expect(isValidSlug("the-grand-ballroom")).toBe(true);
  });

  it("rejects uppercase letters", () => {
    expect(isValidSlug("The-Grand")).toBe(false);
  });

  it("rejects leading/trailing hyphens", () => {
    expect(isValidSlug("-grand-")).toBe(false);
  });

  it("rejects empty string", () => {
    expect(isValidSlug("")).toBe(false);
  });
});

describe("validateBasicInfo", () => {
  it("requires name to be at least 2 characters", () => {
    const errors = validateBasicInfo({ name: "A", slug: "a-slug", venueGroupId: "" }, "idle");
    expect(errors.name).toBe("Name must be at least 2 characters");
  });

  it("requires slug", () => {
    const errors = validateBasicInfo({ name: "Venue", slug: "", venueGroupId: "" }, "idle");
    expect(errors.slug).toBe("Enter a booking page address");
  });

  it("rejects slug with invalid characters", () => {
    const errors = validateBasicInfo(
      { name: "Venue", slug: "Not Valid!", venueGroupId: "" },
      "idle"
    );
    expect(errors.slug).toBe("Use only lowercase letters, numbers and hyphens in the address");
  });

  it("surfaces a taken-slug error from slugStatus", () => {
    const errors = validateBasicInfo(
      { name: "Venue", slug: "taken-slug", venueGroupId: "" },
      "taken"
    );
    expect(errors.slug).toBe(
      'That booking page address is taken. Try "taken-slug-2" or choose another.'
    );
  });

  it("suggests the next number when the taken slug already ends in one", () => {
    const errors = validateBasicInfo(
      { name: "Venue", slug: "bistro-2", venueGroupId: "" },
      "taken"
    );
    expect(errors.slug).toContain('Try "bistro-3"');
  });

  it("returns no errors for valid data with an available slug", () => {
    const errors = validateBasicInfo(
      { name: "Venue", slug: "the-venue", venueGroupId: "" },
      "available"
    );
    expect(errors).toEqual({});
  });

  it("returns no errors when slugStatus is idle and format is valid", () => {
    const errors = validateBasicInfo(
      { name: "Venue", slug: "the-venue", venueGroupId: "" },
      "idle"
    );
    expect(errors).toEqual({});
  });
});

describe("BasicInfoStep booking page preview (#13968)", () => {
  function Form() {
    const [data, setData] = useState<BasicInfoData>({ name: "", slug: "", venueGroupId: "" });
    return <BasicInfoStep data={data} errors={{}} onChange={setData} />;
  }

  it("previews the public page address as the name is typed", () => {
    render(<Form />);
    expect(screen.queryByText(/\/v\//)).toBeNull();

    fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "Bistro Lisboa" } });

    expect(screen.getByLabelText("Booking page address")).toHaveValue("bistro-lisboa");
    expect(
      screen.getByText(`Your booking page: ${appUrl("/v/bistro-lisboa")}`)
    ).toBeInTheDocument();
  });

  it("shows no preview for an address that could not be a page", () => {
    render(<Form />);

    fireEvent.change(screen.getByLabelText("Booking page address"), {
      target: { value: "Not Valid!" },
    });

    expect(screen.queryByText(/\/v\//)).toBeNull();
  });
});
