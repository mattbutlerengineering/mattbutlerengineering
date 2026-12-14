import baseConfig from "./base.js";
import nodeConfig from "./node.js";

// Service logging goes through the shared logger only (#12087;
// docs/adr/ADR-061-services-log-through-the-shared-logger-never-console.md).
// base.js allows console.warn/error/info; services get no allowance, so a
// stray console call can never carry a guest field past the logger's
// redaction. Test files keep the base setting. Existing debt is recorded in
// the package's eslint-suppressions.json (per-file counts that only shrink,
// as in ADR-056). Pinned by scripts/__tests__/service-no-console.test.mjs.
//
// The explicit `allow` replaces base.js's list: ESLint carries rule options
// over when only the severity changes, and the rule's schema rejects an empty
// array. "__none__" is not a console method, so nothing is allowed.
export const serviceNoConsole = {
  files: ["**/src/**/*.ts"],
  ignores: ["**/*.test.ts", "**/*.spec.ts", "**/generated/**"],
  rules: {
    "no-console": ["error", { allow: ["__none__"] }],
  },
};

// Node tier + the no-console rule: the three services.
export default [...nodeConfig, serviceNoConsole];

// Base tier + the no-console rule: packages/service-bootstrap, which lints
// with the base rules only (no type-aware node tier).
export const serviceBaseConfig = [...baseConfig, serviceNoConsole];
