import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FilledField } from "./FilledField.js";

/**
 * Pins the DOM fact behind #12460's `chat-offer-form.spec.ts:53` flake (run 50420548646,
 * run 50415915278): once a field is marked `filled`, the wrapper's `aria-label` ("Guest
 * Name, filled from chat") and the inner control's own label ("Guest Name") share the
 * substring "Guest Name". A non-exact `getByLabelText`/`getByLabel` query for the field's
 * own label therefore resolves to BOTH elements under Playwright's default substring,
 * case-insensitive matching — a strict-mode violation in Playwright, reproduced here with
 * Testing Library's `{ exact: false }` (its default is the opposite of Playwright's: exact
 * match unless told otherwise). `{ exact: true }` (already used for the Date field in that
 * spec, never for Guest Name or Start Time) disambiguates, since "Guest Name" !== "Guest
 * Name, filled from chat" under exact matching.
 */
describe("FilledField", () => {
  it("makes the field's own label ambiguous by substring once filled", () => {
    render(
      <FilledField filled label="Guest Name">
        <input aria-label="Guest Name" />
      </FilledField>
    );

    expect(screen.getAllByLabelText("Guest Name", { exact: false })).toHaveLength(2);
    expect(screen.getByLabelText("Guest Name", { exact: true })).toBe(screen.getByRole("textbox"));
  });

  it("is unambiguous when the field is not filled", () => {
    render(
      <FilledField filled={false} label="Guest Name">
        <input aria-label="Guest Name" />
      </FilledField>
    );

    expect(screen.getAllByLabelText("Guest Name", { exact: false })).toHaveLength(1);
  });
});
