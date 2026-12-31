import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-uncaught-then-finally"];
if (!rule) throw new Error("no-uncaught-then-finally rule not found");

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const message =
  "This voided .then().finally() chain has no .catch(): a rejection goes unhandled and nothing tells the user.";

ruleTester.run("no-uncaught-then-finally", rule, {
  valid: [
    "void save().then(done).catch(report).finally(reset);",
    "void save().then(done, report).finally(reset);",
    "void save().finally(reset);",
    "await save().then(done).finally(reset);",
  ],
  invalid: [{ code: "void save().then(done).finally(reset);", errors: [{ message }] }],
});
