import { expect, it } from "vitest";
import { eligible, consolidate } from "./golden-hour.js";
const experience = {
  id: "show",
  name: "Pre-show",
  durationMinutes: 75,
  minPartySize: 2,
  maxPartySize: 4,
  from: "18:00",
  until: "19:15",
  spend: 45,
};
it("requires the whole stay to fit local hours and party bounds", () => {
  expect(eligible(experience, 1080, 2)).toBe(true);
  expect(eligible(experience, 1095, 2)).toBe(false);
  expect(eligible(experience, 1080, 5)).toBe(false);
});
it("counts competing starts only once per table including turnover", () => {
  const opening = {
    tableId: "a",
    table: "Window",
    time: "2026-12-19T18:00:00Z",
    end: "2026-12-19T19:15:00Z",
    buffer: 15,
    partySize: 2,
    experience,
  };
  expect(
    consolidate([opening, { ...opening, time: opening.end }, { ...opening, tableId: "b" }])
  ).toHaveLength(2);
});
