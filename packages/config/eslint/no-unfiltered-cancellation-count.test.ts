import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-unfiltered-cancellation-count"];
if (!rule) throw new Error("no-unfiltered-cancellation-count rule not found");

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const message =
  'Counting .filter((r) => r.status === "CANCELLED") off this list counts the tables held for a Big Table event and then let go, which no guest cancelled. Filter EVENT_HOLD_RELEASE_REASONS out of the list first, then count the cancellations.';

ruleTester.run("no-unfiltered-cancellation-count", rule, {
  valid: [
    // The Reservations page and the dashboard both drop released holds first.
    {
      code: `const booked = all.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
             const cancelled = booked.filter((r) => r.status === "CANCELLED").length;`,
    },
    {
      code: `const cancelled = all
               .filter((r) => !EVENT_HOLD_RELEASE_REASONS.includes(r.cancellationReason))
               .filter((r) => r.status === "CANCELLED").length;`,
    },
    // Other statuses are a guest's own outcome, never a released hold.
    { code: `const confirmed = all.filter((r) => r.status === "CONFIRMED").length;` },
    { code: `const noShows = all.filter((r) => r.status === "NO_SHOW").length;` },
    // A list of cancellations, not a count: the venue may well want to read them.
    { code: `const cancelled = all.filter((r) => r.status === "CANCELLED");` },
  ],
  invalid: [
    {
      code: `const cancelled = allReservations.filter((r) => r.status === "CANCELLED").length;`,
      errors: [{ message }],
    },
    {
      code: `const cancelled = (data ?? []).filter((r) => r.status === "CANCELLED").length;`,
      errors: [{ message }],
    },
    {
      code: `const all = data ?? [];
             const cancelled = all.filter((r) => {
               return r.status === "CANCELLED";
             }).length;`,
      errors: [{ message }],
    },
  ],
});
