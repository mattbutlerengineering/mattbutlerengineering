import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["require-explicit-time-zone"];
if (!rule) throw new Error("require-explicit-time-zone rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

const message =
  "Date formatting in a service must name an explicit `timeZone`; without one the server process's zone decides what a guest reads (#13650).";

ruleTester.run("require-explicit-time-zone", rule, {
  valid: [
    // The fix that landed in #13650: an explicit zone.
    {
      code: 'date.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });',
    },
    // A zone from a variable, in shorthand form.
    {
      code: 'new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric" });',
    },
    // A zone computed from a venue setting.
    {
      code: 'new Intl.DateTimeFormat("en-US", { timeZone: tz ?? "UTC", hour: "numeric" });',
    },
    // Options come from a spread, so this rule cannot see the keys: stay quiet
    // rather than guess (the key may well be in there).
    {
      code: 'new Intl.DateTimeFormat("en-US", { ...options });',
    },
    // Options are a variable, not an object literal: same reason.
    {
      code: 'date.toLocaleTimeString("en-US", formatOptions);',
    },
    // Number formatting, not date formatting — untouched.
    {
      code: "amountCents.toLocaleString();",
    },
    {
      code: 'new Intl.NumberFormat("en-US", { style: "currency", currency: "GBP" });',
    },
    // A differently-named Intl formatter is not this rule's business.
    {
      code: 'new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });',
    },
  ],
  invalid: [
    // The exact line #13650 fixed in services/reservations' Twilio SMS adapter:
    // a guest in a venue's own zone could be told the wrong day.
    {
      code: 'date.toLocaleDateString("en-US", { month: "long", day: "numeric" });',
      errors: [{ message }],
    },
    // No options object at all.
    {
      code: "date.toLocaleDateString();",
      errors: [{ message }],
    },
    {
      code: 'date.toLocaleTimeString("en-GB");',
      errors: [{ message }],
    },
    // Intl.DateTimeFormat with date/time fields but no zone.
    {
      code: 'new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit" });',
      errors: [{ message }],
    },
    // Intl.DateTimeFormat with no options at all.
    {
      code: 'new Intl.DateTimeFormat("en-US");',
      errors: [{ message }],
    },
    // Called without `new` — same formatter, same trap.
    {
      code: 'Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(d);',
      errors: [{ message }],
    },
    // A computed `timeZone` key is not an explicit zone this rule can read.
    {
      code: 'new Intl.DateTimeFormat("en-US", { [key]: "UTC", hour: "numeric" });',
      errors: [{ message }],
    },
  ],
});
