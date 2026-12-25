// Root ESLint config for monorepo — used by lint-staged when running from repo root,
// and by `eslint <path>` for any directory without its own eslint.config.js (flat
// config has no cascade, so those paths fall back to this one).
// Each workspace package also has its own eslint.config.js for targeted linting.
import turbo from "eslint-plugin-turbo";
import baseConfig from "./packages/config/eslint/base.js";

// Every plain-JS file the root config serves runs on Node — repo scripts,
// Claude hooks, root-level config files. (Package sources resolve their own
// eslint.config.js first, so they never reach this fallback.) The base config
// keeps `no-undef` on for JS and declares no runtime globals, so without these
// every `process`/`console` reference is an error — 814 of the 826 findings
// when scripts/ was first linted. Explicit list rather than the `globals`
// package: that package is not a declared dependency anywhere in the
// workspace, and infrastructure/worker/eslint.config.js sets the precedent.
const NODE_GLOBALS = {
  AbortController: "readonly",
  AbortSignal: "readonly",
  Buffer: "readonly",
  clearInterval: "readonly",
  clearTimeout: "readonly",
  console: "readonly",
  fetch: "readonly",
  performance: "readonly",
  process: "readonly",
  setInterval: "readonly",
  setTimeout: "readonly",
  TextDecoder: "readonly",
  TextEncoder: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
};

export default [
  ...baseConfig,
  {
    plugins: {
      turbo,
    },
    rules: {
      // ADR-077 rule 8 / #13725: surface env reads not declared in turbo.json.
      // Kept at "warn" here because root eslint.config.js serves standalone CLI
      // scripts (scripts/**, .claude/**, root configs) with 142 pre-existing
      // runtime/test reads (GITHUB_*, CLOUDFLARE_*, SENTRY_*, LANGFUSE_*, etc.)
      // that must not be added to globalEnv/globalPassThroughEnv, and
      // lint-staged runs root .mjs files from repo root rather than scripts/.
      // Workspace packages have their own eslint.config.js (flat config has no
      // cascade) and 492 additional service-runtime/test env reads; promoting
      // this to packages/config/eslint/base.js as "error" needs a scoped
      // allowList + per-package eslint-suppressions.json follow-up.
      "turbo/no-undeclared-env-vars": "warn",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: NODE_GLOBALS },
  },
  {
    // CommonJS by extension: the configs tools load with `require()`
    // (.dependency-cruiser.cjs, lighthouserc.cjs) and what they require.
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        __dirname: "readonly",
        __filename: "readonly",
        module: "writable",
        require: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    // Repo-maintenance scripts and Claude automation are CLIs — stdout output
    // is their product (.claude/hooks/* speak their protocol over stdout, and
    // .claude/skills/*/scripts/* print reports). scripts/ is linted by
    // `pnpm --dir scripts lint` (turbo `lint` task) and staged .mjs files by
    // lint-staged; this keeps that gate signal, not noise.
    files: [".claude/**", "scripts/**"],
    rules: {
      "no-console": "off",
    },
  },
];
