import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import localRules from "./local-rules.js";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    plugins: {
      "mbe-local": localRules,
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "mbe-local/no-tailwind-classes": "error",
      "mbe-local/require-rfc-7807-errors": "error",
      // Immutability-first convention (AGENTS.md): never mutate function arguments.
      "no-param-reassign": "error",
      // Repo convention: no console.log in production code — use the observability
      // package. warn/error/info stay allowed for operational logging. CLI packages
      // (tools/cli) and repo scripts opt out in their own configs: flat-config file
      // globs resolve relative to each consumer's config, so a shared "tools/**"
      // exemption can never match from inside the tools package itself.
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
    },
  },
  // Type-checked promise safety for production TypeScript source
  // (docs/adr/ADR-067-type-aware-promise-lint-rules-are-errors-with-suppressed-debt.md).
  // A floating or misused promise fails silently at runtime. Existing
  // violations sit in each package's eslint-suppressions.json (counts only
  // shrink); a new one fails lint. The node preset repeats these rules for
  // test files.
  {
    files: ["**/src/**/*.ts"],
    // Tests stay out: several packages' tsconfig excludes them, and the project
    // service cannot parse a file no tsconfig includes. The node preset covers
    // node-tier tests itself.
    ignores: ["**/generated/**", "**/*.test.ts", "**/*.spec.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  // ADR-068 addendum (#12272): a handler reading request.body/request.query
  // with no Fastify schema or Zod parse step in the same handler. Scoped to
  // TypeScript source under src/ (like the promise rules above) so it never
  // sees infrastructure/worker's plain-.js Cloudflare Worker code, whose
  // `Request.body` is the unrelated Fetch API ReadableStream, not a Fastify
  // request body. Existing hits (mostly contract-derived schemas this
  // per-file rule can't see) sit in each package's eslint-suppressions.json;
  // counts only shrink.
  {
    files: ["**/src/**/*.ts"],
    ignores: ["**/generated/**", "**/*.test.ts", "**/*.spec.ts"],
    rules: {
      "mbe-local/no-unvalidated-request-input": "error",
    },
  },
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/.turbo/**"],
  }
);
