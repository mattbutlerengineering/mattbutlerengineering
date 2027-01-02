import reactConfig from "@mbe/config/eslint/react";

export default [
  ...reactConfig,
  {
    ignores: ["dist/**"],
  },
  {
    // vi.mock() factories use capitalized property keys (Button, Text, etc.) that
    // react/jsx-no-undef misidentifies as undefined JSX components when linted
    // from the monorepo root via lint-staged. Disable for test files only.
    files: ["**/*.test.tsx"],
    rules: {
      "react/jsx-no-undef": "off",
    },
  },
  {
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/require-empty-state-anatomy": "error" },
  },
  {
    // A fixed-delay wait races the app's render instead of waiting on it: pass
    // on a fast machine, flake under load. search.spec.ts used to sleep after
    // every keystroke though ShowcaseSidebar's filter has no debounce to wait
    // on — the sleep was pure guesswork. Scoped to this file, not all of
    // e2e/**, because other specs (e.g. hover-card-nav-click.spec.ts) still
    // have unburned-down waitForTimeout calls this PR doesn't touch.
    files: ["e2e/search.spec.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='waitForTimeout']",
          message:
            "No arbitrary waitForTimeout: wait on the app with expect(...)/expect.poll(...) instead.",
        },
      ],
    },
  },
];
