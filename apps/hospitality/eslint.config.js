import reactConfig from "@mbe/config/eslint/react";
import playwright from "eslint-plugin-playwright";

const LOCALIZED_FILES = ["src/**/*.{ts,tsx}"];

export default [
  ...reactConfig,
  {
    // scripts/** is Node-context build tooling (console/process, no browser
    // globals) invoked directly via `node`, not part of the app bundle — same
    // exemption packages/rialto/eslint.config.js uses for its own scripts/.
    ignores: ["scripts/**"],
  },
  {
    // This app uses Rialto components exclusively (see CLAUDE.md); native browser
    // dialogs bypass the app's own theming/a11y and must never be used here.
    // See #4987 — window.confirm() in the floor-plan editor bypassed ConfirmDialog.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "confirm", message: "Use rialto ConfirmDialog instead of window.confirm()." },
        { name: "alert", message: "Use a rialto dialog/toast instead of window.alert()." },
        {
          name: "prompt",
          message: "Use a rialto dialog with a form input instead of window.prompt().",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "window",
          property: "confirm",
          message: "Use rialto ConfirmDialog instead of window.confirm().",
        },
        {
          object: "window",
          property: "alert",
          message: "Use a rialto dialog/toast instead of window.alert().",
        },
        {
          object: "window",
          property: "prompt",
          message: "Use a rialto dialog with a form input instead of window.prompt().",
        },
      ],
    },
  },
  {
    // Localization gate (docs/features/localization): hardcoded UI text is an
    // error in every path already converted to the locale's messages. Each
    // translation change widens LOCALIZED_FILES; it becomes src/** once the
    // whole package is localized.
    files: LOCALIZED_FILES,
    ignores: ["**/*.test.{ts,tsx}", "**/*.stories.tsx"],
    rules: { "mbe-local/no-literal-ui-strings": "error" },
  },
  {
    // Playwright spec rules (#11913, ADR-056). Existing violations are
    // recorded in eslint-suppressions.json (per-file, per-rule counts that
    // can only shrink: `eslint --prune-suppressions` after fixing some); a new
    // one fails lint. Pinned by playwright-rules.test.ts.
    plugins: { playwright },
    files: ["e2e/**/*.{ts,tsx}"],
    ignores: ["e2e/fixtures/**", "e2e/**/*.test.{ts,tsx}"],
    languageOptions: {
      parserOptions: { project: "./tsconfig.e2e.json", tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "playwright/missing-playwright-await": "error",
      "playwright/no-networkidle": "error",
      "playwright/no-page-pause": "error",
      "playwright/no-useless-not": "error",
      "playwright/valid-expect": "error",
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-raw-locators": "error",
      "playwright/no-focused-test": "error",
      "playwright/no-skipped-test": "error",
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
];
