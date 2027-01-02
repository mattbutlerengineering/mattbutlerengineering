// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import reactConfig from "@mbe/config/eslint/react";

const LOCALIZED_FILES = ["src/**/*.{ts,tsx}"];

export default [
  ...reactConfig,
  {
    ignores: ["dist/**", "scripts/**", "storybook-static/**"],
  },
  ...storybook.configs["flat/recommended"],
  {
    // A focusable ARIA separator is a window splitter widget, which jsx-a11y 6 treats as static.
    // https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/
    files: ["src/components/Drawer/DrawerResizeHandle.tsx"],
    rules: {
      "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: ["separator"] }],
      "jsx-a11y/no-noninteractive-element-interactions": [
        "error",
        { div: ["onKeyDown", "onDoubleClick"] },
      ],
    },
  },
  {
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/require-empty-state-anatomy": "error" },
  },
  {
    // Localization gate (docs/features/localization): hardcoded UI text is an
    // error across the whole package. The showcase app and a11y fixtures are
    // demo content, not library UI, so they are exempt.
    files: LOCALIZED_FILES,
    ignores: ["**/*.test.{ts,tsx}", "**/*.stories.tsx", "src/showcase/**", "src/test/**"],
    rules: { "mbe-local/no-literal-ui-strings": "error" },
  },
  {
    // Both upload components clear the input after a pick (and a drop never
    // fills it), so a bare `required={required}` blocks native submit (#14517).
    files: ["src/components/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXOpeningElement[name.name='input']:has(JSXAttribute[name.name='type'][value.value='file']) > JSXAttribute[name.name='required'] > JSXExpressionContainer > Identifier",
          message:
            "Require a file input only while nothing has been accepted: its own value is cleared.",
        },
      ],
    },
  },
  {
    // Minor units differ by currency (JPY has none, KWD three digits), so a fixed 100 is wrong.
    files: ["src/components/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='format'] > BinaryExpression[operator='/'][right.value=100]",
          message: "Divide by the currency's own fraction digits, not a fixed 100.",
        },
      ],
    },
  },
  {
    // A spread placed after a built-in handler lets the caller's prop replace it (#14748).
    // Scoped: elsewhere the handler's prop is often destructured, which a selector cannot see.
    files: ["src/components/Autocomplete/Autocomplete.tsx", "src/components/Tree/Tree.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXAttribute[name.name=/^on[A-Z]/]:matches([value.expression.name=/^handle/], [value.expression.type='ArrowFunctionExpression']) ~ JSXSpreadAttribute",
          message:
            "Spread props before built-in event handlers, and call the caller's handler from yours.",
        },
      ],
    },
  },
  {
    // A field's single error message (id'd for aria-describedby, styled from a
    // `styles.*Error*` class) is a fresh DOM insertion every time it appears, so
    // role="alert" is the only thing that gets it announced — see Input,
    // NumberInput, PinInput, Select, TextArea, Combobox (#4833/#4841/#4842) and
    // Checkbox/RadioGroup/FileUpload/ImageUpload (#15230/#15231), four of which
    // shipped without it before someone noticed. A multi-error list (e.g.
    // Form's errorSummary, ProposalCard's formErrors) puts role="alert" on the
    // wrapping live region instead, so this only targets elements carrying
    // their own `id` — the aria-describedby target convention every singular
    // field error above already follows.
    files: ["src/components/**/*.tsx"],
    ignores: ["**/*.test.tsx", "**/*.stories.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXOpeningElement:has(JSXAttribute[name.name='id']):has(JSXAttribute[name.name='className'] MemberExpression[property.name=/[Ee]rror/]):not(:has(JSXAttribute[name.name='role'][value.value='alert']))",
          message:
            'A field error element with an id (the aria-describedby target) and an "error" style class must also carry role="alert", or assistive tech never announces it (#15231).',
        },
      ],
    },
  },
];
