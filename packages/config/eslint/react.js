import baseConfig from "./base.js";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";
import eslintReact from "@eslint-react/eslint-plugin";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactRefresh from "eslint-plugin-react-refresh";

// Module boundary enforcement — block backend-only packages and entrypoints in
// frontend apps. Shared between the production rule below and the test-file
// override, which keeps these bans but drops the framer-motion one: test
// files legitimately import framer-motion's real useReducedMotion() to arm
// ADR-025 tripwires and mocks (packages/rialto/src/test/*).
const BACKEND_BOUNDARY_RESTRICTED_IMPORTS = {
  paths: [
    {
      name: "@mbe/service-bootstrap",
      message: "Backend-only package. Cannot import in frontend apps.",
    },
    {
      name: "@mbe/sentry/node",
      message: "Backend entrypoint. Use @mbe/sentry/react in frontend apps.",
    },
    {
      name: "@mbe/auth/fastify",
      message: "Backend entrypoint. Use @mbe/auth/react in frontend apps.",
    },
  ],
  patterns: [
    {
      group: ["@mbe/agent-core", "@mbe/agent-core/*"],
      message: "Backend-only package. Cannot import in frontend apps.",
    },
    {
      group: ["@mbe/sentry/node"],
      message: "Backend entrypoint. Cannot import in frontend apps.",
    },
  ],
};

export default [
  ...baseConfig,
  eslintReact.configs.recommended,
  {
    settings: { react: { version: "19" } },
    plugins: {
      react: reactPlugin,
      "react-hooks": reactHooksPlugin,
      "jsx-a11y": jsxA11y,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactPlugin.configs.flat.recommended.rules,
      ...reactPlugin.configs.flat["jsx-runtime"].rules,
      ...reactHooksPlugin.configs.flat.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // Errors, with existing violations in each app's eslint-suppressions.json
      // (counts only shrink). See docs/adr/ADR-060-react-hooks-and-a11y-lint-rules-are-errors-with-suppressed-debt.md
      // and scripts/__tests__/react-lint-rules.test.mjs.
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/purity": "error",
      "react-hooks/component-hook-factories": "error",
      // A Context.Provider value that is a fresh object/array/function literal every
      // render re-renders every consumer on every render of the provider, regardless
      // of whether the data changed (#mbe-auditor: Toast.tsx's `value={{ toast, dismiss }}`).
      "react/jsx-no-constructed-context-values": "error",
      "react/prop-types": "off",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // no-console (error, allow warn/error/info) and no-explicit-any (error)
      // are inherited from the base config.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...BACKEND_BOUNDARY_RESTRICTED_IMPORTS.paths,
            {
              name: "framer-motion",
              importNames: ["useReducedMotion"],
              message:
                "Never call framer-motion's useReducedMotion() directly — it ignores " +
                '<RialtoProvider motion="reduced">. Resolve motion through Rialto\'s ' +
                "useMotionPreset() instead (ADR-025).",
            },
          ],
          patterns: BACKEND_BOUNDARY_RESTRICTED_IMPORTS.patterns,
        },
      ],
      "mbe-local/prefer-rialto-components": "warn",
      "mbe-local/require-accessible-field-label": "error",
      "mbe-local/no-case-sensitive-shortcut": "error",
      "mbe-local/require-required-prop-with-visible-marker": "error",
      "mbe-local/scroll-to-anchor-moves-focus": "error",
      "mbe-local/no-static-aria-selected": "error",
      "mbe-local/no-early-return-before-open-prop": "error",
      "mbe-local/require-submit-pending-guard": "error",
      "mbe-local/require-selection-aware-paste-splice": "error",
      "mbe-local/no-aria-key-as-visible-label": "error",
      "react/jsx-no-undef": "off",
      // Warn on hardcoded hex colors in JSX — prefer Rialto CSS tokens (var(--rialto-*))
      "no-restricted-syntax": [
        "warn",
        {
          selector:
            "JSXAttribute[value.type='Literal'][value.value=/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]",
          message:
            "Avoid hardcoded hex colors in JSX. Use Rialto CSS tokens (var(--rialto-*)) instead.",
        },
        {
          selector:
            "Property[value.type='Literal'][value.value=/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/][parent.parent.type='JSXExpressionContainer']",
          message:
            "Avoid hardcoded hex colors in JSX expressions. Use Rialto CSS tokens (var(--rialto-*)) instead.",
        },
      ],
    },
  },
  {
    files: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", "**/test/**"],
    rules: {
      "mbe-local/prefer-rialto-components": "off",
      // Test suites deliberately exercise the unlabeled render path (e.g.
      // verifying no <label> renders when the label prop is omitted) —
      // that's a valid, intentional case, not a real accessibility gap.
      "mbe-local/require-accessible-field-label": "off",
      // Test stubs that stand in for a shortcut handler are not one.
      "mbe-local/no-case-sensitive-shortcut": "off",
      // Tests may use `any` for mock shapes without failing lint (102 existing
      // uses measured 2026-07-12, issue #3402); production code errors via base.
      "@typescript-eslint/no-explicit-any": "warn",
      // Test files and test-support helpers (packages/rialto/src/test/*)
      // legitimately import framer-motion's real useReducedMotion() to arm
      // ADR-025 tripwires and build mocks; only the backend-boundary bans
      // still apply here.
      "no-restricted-imports": ["error", BACKEND_BOUNDARY_RESTRICTED_IMPORTS],
    },
  },
  {
    // Playwright specs and fixtures run in Node and never render React, so the
    // React rule families do not describe them. The concrete false positive:
    // a fixture's second callback parameter is conventionally named `use`
    // (`async ({ page }, use) => { await use(page) }`), and both rules-of-hooks
    // implementations read that call as React's `use()` hook escaping a
    // component. Scoped off here rather than suppressed per-file, because the
    // shape recurs in every fixture file. Last in the array so it also applies
    // to `e2e/**` files the `*.test.{ts,tsx}` block above matches.
    files: ["**/e2e/**"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
      "@eslint-react/rules-of-hooks": "off",
    },
  },
];
