import baseConfig from "./eslint/base.js";

export default [
  ...baseConfig,
  {
    // The presets run on Node. Explicit list, as in the root eslint.config.js.
    files: ["**/*.js"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly", URL: "readonly" },
    },
  },
  {
    // The guard's job is to wrap console.warn/console.error.
    files: ["vitest/warning-guard.js"],
    rules: { "no-console": "off" },
  },
];
