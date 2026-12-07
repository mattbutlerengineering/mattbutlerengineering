import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { OccasionSeatingFields } from "./OccasionSeatingFields.js";

function mount(filled: { occasion: boolean; seatingPreference: boolean }) {
  render(
    <OccasionSeatingFields
      occasion="birthday"
      seatingPreference="no_preference"
      onOccasionChange={() => {}}
      onSeatingPreferenceChange={() => {}}
      filled={filled}
    />
  );
}

describe("OccasionSeatingFields", () => {
  it("tags only the select the chat filled (#11196)", () => {
    mount({ occasion: true, seatingPreference: false });
    expect(document.querySelectorAll("[data-filled-from-chat]")).toHaveLength(1);
    expect(screen.getAllByRole("group")).toHaveLength(1);
  });

  it("tags both when the chat filled both", () => {
    mount({ occasion: true, seatingPreference: true });
    expect(document.querySelectorAll("[data-filled-from-chat]")).toHaveLength(2);
  });

  it("tags neither without chat marks", () => {
    mount({ occasion: false, seatingPreference: false });
    expect(document.querySelectorAll("[data-filled-from-chat]")).toHaveLength(0);
  });
});
