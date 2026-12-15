import baseConfig from "./base.js";
import nodeConfig from "./node.js";

// Service logging goes through the shared logger only (#12087;
// docs/adr/ADR-062-services-log-through-the-shared-logger-never-console.md).
// base.js allows console.warn/error/info; services get no allowance, so a
// stray console call can never carry a guest field past the logger's
// redaction. Test files keep the base setting. Code with no logger yet
// takes one inline disable naming why (see the ADR). Pinned by scripts/__tests__/service-no-console.test.mjs.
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

// ADR-068 addendum (#12272): a handler reading request.body/request.query
// with no Fastify schema or Zod parse step in the same handler. Lives here,
// not in base.js, because flat-config `files` globs resolve relative to each
// CONSUMING package's own directory (CLAUDE.md), so a path glob inside the
// shared base preset can never tell "a service's src/" apart from "an app's
// src/" — only which preset a package imports can. `service.js` is imported
// by the three Fastify services (and, via `serviceBaseConfig`, by
// `packages/service-bootstrap`, the one non-service package with Fastify
// plugin code); apps import `react.js` instead, which never reaches this
// rule, so apps/hospitality's and apps/rialto-web's client-side chat-stream
// code (reading an unrelated `ChatStreamRequest.body` shape, never a Fastify
// request) is correctly out of scope. Existing hits (mostly contract-derived
// schemas this per-file rule can't see) sit in each service's
// eslint-suppressions.json; counts only shrink.
const noUnvalidatedRequestInput = {
  files: ["**/src/**/*.ts"],
  ignores: ["**/generated/**", "**/*.test.ts", "**/*.spec.ts"],
  rules: {
    "mbe-local/no-unvalidated-request-input": "error",
  },
};

// Node tier + the no-console rule: the three services.
export default [...nodeConfig, serviceNoConsole, noUnvalidatedRequestInput];

// Base tier + the no-console rule: packages/service-bootstrap, which lints
// with the base rules only (no type-aware node tier).
export const serviceBaseConfig = [...baseConfig, serviceNoConsole, noUnvalidatedRequestInput];
