import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-case-sensitive-shortcut"];
if (!rule) throw new Error("no-case-sensitive-shortcut rule not found");

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const message =
  "Caps Lock upper-cases event.key, so this shortcut stops working. Compare event.key.toLowerCase().";

ruleTester.run("no-case-sensitive-shortcut", rule, {
  valid: [
    { code: 'if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") open();' },
    { code: 'if (e.ctrlKey && e.key === "Enter") send();' },
    { code: 'if (e.key === "j") next();' },
  ],
  invalid: [
    { code: 'if ((e.metaKey || e.ctrlKey) && e.key === "k") open();', errors: [{ message }] },
    { code: 'if (e.ctrlKey && "s" === e.key) save();', errors: [{ message }] },
  ],
});
