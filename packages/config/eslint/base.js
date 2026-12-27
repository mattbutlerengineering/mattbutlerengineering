import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import localRules from "./local-rules.js";

// ESLint's cache key hashes the resolved config but not rule function bodies, so
// editing local-rules.js alone keeps stale clean results under `--cache`. A hash of
// the file in `settings` is part of the config, so any rule edit changes the key.
export const localRulesHash = createHash("sha1")
  .update(readFileSync(new URL("./local-rules.js", import.meta.url)))
  .digest("hex");

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    settings: {
      "mbe-local-rules-hash": localRulesHash,
    },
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
      "mbe-local/require-exit-code-in-main-catch": "error",
      // Immutability-first convention (AGENTS.md): never mutate function arguments.
      "no-param-reassign": "error",
      // Repo convention: no console.log in production code — use the observability
      // package. warn/error/info stay allowed for operational logging. CLI packages
      // (tools/cli) and repo scripts opt out in their own configs: flat-config file
      // globs resolve relative to each consumer's config, so a shared "tools/**"
      // exemption can never match from inside the tools package itself.
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
      // Quality ratchet (measured 2026-12-18 across every package: zero hits for the
      // first group, so they cost nothing today and block regressions).
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-new-wrappers": "error",
      "no-return-assign": "error",
      "no-self-compare": "error",
      "no-lone-blocks": "error",
      "no-multi-str": "error",
      "no-unneeded-ternary": "error",
      "no-useless-computed-key": "error",
      "no-useless-rename": "error",
      "no-extend-native": "error",
      "no-label-var": "error",
      "no-constructor-return": "error",
      "prefer-object-spread": "error",
      // Autofixable, a handful of hits fixed in the same change.
      "no-useless-return": "error",
      "no-else-return": "error",
      "object-shorthand": ["error", "always"],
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
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/.turbo/**"],
  }
);
