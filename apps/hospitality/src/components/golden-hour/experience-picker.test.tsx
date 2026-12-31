import { it, expect } from "vitest";
import { render } from "@testing-library/react";
import type { TimeSlot } from "@mbe/types";
import { ExperiencePicker } from "./experience-picker.js";

const slots: TimeSlot[] = [];

it("renders the golden hour time filter with the accessible rialto Input, not a raw native field (CLAUDE.md: Rialto components exclusively)", () => {
  const { container } = render(
    <ExperiencePicker slots={slots} timeZone="UTC" select={() => {}} busy={false} />
  );
  // Rialto's Input stamps this marker on the native <input> it wraps; a bare
  // <input> rendered straight in JSX never carries it.
  expect(container.querySelector('input[data-rialto-group-control="input"]')).not.toBeNull();
});
