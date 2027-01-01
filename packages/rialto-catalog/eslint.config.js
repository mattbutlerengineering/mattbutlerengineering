import baseConfig from "@mbe/config/eslint/base";

export default [
  ...baseConfig,
  {
    // `useState(props.x)` reads a spec's preset once, so a re-sent spec with a
    // new value is ignored (#15636). Use `usePreset` or `useHeldPreset`.
    files: ["src/registry.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='useState'] MemberExpression[object.name='props']",
          message: "A spec prop held in useState goes stale; use usePreset or useHeldPreset.",
        },
      ],
    },
  },
];
