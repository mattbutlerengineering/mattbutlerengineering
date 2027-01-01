import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-unguarded-cancelled-filter"];
if (!rule) throw new Error("no-unguarded-cancelled-filter rule not found");

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const message =
  'This list still holds the tables a released Big Table hold left behind, so .filter((r) => r.status === "CANCELLED") picks up rows no guest cancelled. Drop EVENT_HOLD_RELEASE_REASONS from the list first.';

ruleTester.run("no-unguarded-cancelled-filter", rule, {
  valid: [
    // Both shapes the app already uses: a guarded variable, and a guarded chain.
    {
      code: `const booked = all.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
             const cancelled = booked.filter((r) => r.status === "CANCELLED").length;`,
    },
    {
      code: `const cancelled = all
               .filter((r) => !EVENT_HOLD_RELEASE_REASONS.includes(r.cancellationReason))
               .filter((r) => r.status === "CANCELLED");`,
    },
    // The guard sits at the root of a longer chain.
    {
      code: `const booked = all.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
             const big = booked.filter((r) => r.partySize > 2).filter((r) => r.status === "CANCELLED");`,
    },
    // The guard is one declaration further back.
    {
      code: `const booked = all.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
             const today = booked;
             const cancelled = today.filter((r) => r.status === "CANCELLED").length;`,
    },
    // The hook's own booked list: it dropped the released holds before returning.
    {
      code: `const { reservations } = useReservationDisplay(params);
             const cancelled = reservations.filter((r) => r.status === "CANCELLED").length;`,
    },
    // Other statuses are a guest's own outcome, never a released hold.
    { code: `const confirmed = all.filter((r) => r.status === "CONFIRMED").length;` },
    { code: `const noShows = all.filter((r) => r.status === "NO_SHOW").length;` },
  ],
  invalid: [
    {
      code: `const cancelled = allReservations.filter((r) => r.status === "CANCELLED").length;`,
      errors: [{ message }],
    },
    // The count is read later, so requiring a chained .length would miss this (the dashboard's shape).
    {
      code: `const cancelled = all.filter((r) => r.status === "CANCELLED");
             const rate = cancelled.length / all.length;`,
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
    // A parameter shadows the guarded list of the same name; nothing guarded what arrived.
    {
      code: `const booked = all.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
             function countCancelled(booked) {
               return booked.filter((r) => r.status === "CANCELLED").length;
             }`,
      errors: [{ message }],
    },
    // `data` is the raw list even when a sibling binding is the booked one.
    {
      code: `const { data, reservations } = useReservationDisplay(params);
             const cancelled = (data ?? []).filter((r) => r.status === "CANCELLED").length;`,
      errors: [{ message }],
    },
  ],
});
