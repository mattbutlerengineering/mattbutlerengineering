import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-raw-calendar-date"];
if (!rule) throw new Error("no-raw-calendar-date rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const message = "Format a calendar date with useVenueFormat().formatCalendarDate().";

ruleTester.run("no-raw-calendar-date", rule, {
  valid: [
    { code: "const x = () => <Text>{formatCalendarDate(r.date, opts)}</Text>;" },
    { code: "const x = () => <Row date={r.date} />;" },
  ],
  invalid: [
    { code: "const x = () => <Text>{r.date}</Text>;", errors: [{ message }] },
    { code: "const x = () => <>{booking.date}</>;", errors: [{ message }] },
  ],
});
