import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["prefer-rialto-components"];
if (!rule) throw new Error("prefer-rialto-components rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

const RIALTO = "@mattbutlerengineering/rialto";

ruleTester.run("prefer-rialto-components", rule, {
  valid: [
    // No mapped native elements — nothing to report.
    {
      code: "const x = () => <Button>Click</Button>;\n",
    },
    // The Rialto package itself is exempt (circularity guard).
    {
      code: "const x = () => <button>Click</button>;\n",
      filename: "/repo/packages/rialto/src/Button.tsx",
    },
  ],
  invalid: [
    // NO import present: still warns on both tags, but MUST NOT autofix —
    // renaming without the import would produce TS2304 / ReferenceError.
    // `output: null` asserts no autofix is suggested (code left unchanged).
    {
      code: "const x = () => <button>Click</button>;\n",
      errors: 2,
      output: null,
    },
    // span -> Text, no import: warns, no autofix.
    {
      code: "const x = () => <span>hi</span>;\n",
      errors: 2,
      output: null,
    },
    // A DIFFERENT Rialto component is imported, but not the mapped one:
    // Button is not in scope, so no autofix.
    {
      code: `import { Input } from "${RIALTO}";\nconst x = () => <button>Click</button>;\n`,
      errors: 2,
      output: null,
    },
    // Button IS imported: fixer renames BOTH the opening and closing tag.
    {
      code: `import { Button } from "${RIALTO}";\nconst x = () => <button>Click</button>;\n`,
      errors: 2,
      output: `import { Button } from "${RIALTO}";\nconst x = () => <Button>Click</Button>;\n`,
    },
    // Text IS imported (span/p map to Text): both tags renamed consistently.
    {
      code: `import { Text } from "${RIALTO}";\nconst x = () => <span>hi</span>;\n`,
      errors: 2,
      output: `import { Text } from "${RIALTO}";\nconst x = () => <Text>hi</Text>;\n`,
    },
  ],
});

const requireErrorAlertTitle = localRules.rules["require-error-alert-title"];
if (!requireErrorAlertTitle) throw new Error("require-error-alert-title rule not found");

ruleTester.run("require-error-alert-title", requireErrorAlertTitle, {
  valid: [
    // Error Alert with a title — the case this rule exists to require.
    { code: '<Alert variant="error" title="Couldn\'t save">{msg}</Alert>;\n' },
    // Non-error variants need no title.
    { code: '<Alert variant="warning">{msg}</Alert>;\n' },
    { code: '<Alert variant="success">{msg}</Alert>;\n' },
    { code: "<Alert>{msg}</Alert>;\n" },
    // A dynamic (non-literal) variant can't be checked statically — skip it.
    { code: "<Alert variant={variant}>{msg}</Alert>;\n" },
    // Some other component named Alert-ish but not exactly `Alert` is out of scope.
    { code: '<MyAlert variant="error">{msg}</MyAlert>;\n' },
  ],
  invalid: [
    {
      code: '<Alert variant="error">{msg}</Alert>;\n',
      errors: 1,
    },
    {
      code: '<Alert variant={"error"}>{msg}</Alert>;\n',
      errors: 1,
    },
  ],
});

const noBareErrorAlert = localRules.rules["no-bare-error-alert"];
if (!noBareErrorAlert) throw new Error("no-bare-error-alert rule not found");

ruleTester.run("no-bare-error-alert", noBareErrorAlert, {
  valid: [
    // Non-error variants are unaffected — only "error" must route through ErrorRetryBanner.
    { code: '<Alert variant="warning">{msg}</Alert>;\n' },
    { code: "<Alert>{msg}</Alert>;\n" },
    // A dynamic (non-literal) variant can't be checked statically — skip it, as in the title rule.
    { code: "<Alert variant={variant}>{msg}</Alert>;\n" },
  ],
  invalid: [
    {
      code: '<Alert variant="error" title="Couldn\'t load">{msg}</Alert>;\n',
      errors: 1,
    },
    {
      code: '<Alert variant={"error"}>{msg}</Alert>;\n',
      errors: 1,
    },
  ],
});
