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

// ADR-077 rule 8 / #13725: exact anchored allowlist of pre-existing env vars
// read by standalone CLI tooling served by this root config (scripts/**,
// .claude/**, root configs). These are NOT added to turbo.json globalEnv or
// globalPassThroughEnv so Turbo cache purity stays intact. Any new undeclared
// env read fails lint at "error".
const CLI_ENV_ALLOWLIST = [
  "^AGENT_DAILY_SPEND_LIMIT$",
  "^BRANCH$",
  "^CHAT_PROBE_RUN_URL$",
  "^CHAT_PROBE_SET$",
  "^CHAT_PROBE_TIME_ZONE$",
  "^CHAT_PROBE_VENUE_ID$",
  "^CLOUDFLARE_ACCOUNT_ID$",
  "^CLOUDFLARE_API_TOKEN$",
  "^DEPLOY_SHA$",
  "^DEP_SYNC_SCOPE$",
  "^DESTRUCTIVE_MIGRATION_BASE$",
  "^DIFF_ARTIFACT_DIR$",
  "^DIGITALOCEAN_TOKEN$",
  "^DRY_RUN$",
  "^E2E_FAILURE_THRESHOLD$",
  "^GH_REPO$",
  "^GH_TOKEN$",
  "^GITHUB_ACTOR$",
  "^GITHUB_HEAD_REF$",
  "^GITHUB_OUTPUT$",
  "^GITHUB_REPOSITORY$",
  "^GITHUB_RUN_ATTEMPT$",
  "^GITHUB_RUN_ID$",
  "^GITHUB_SERVER_URL$",
  "^GITHUB_SHA$",
  "^GITHUB_STEP_SUMMARY$",
  "^GITHUB_WORKSPACE$",
  "^GIT_AUTHOR_EMAIL$",
  "^GIT_AUTHOR_NAME$",
  "^GIT_COMMITTER_EMAIL$",
  "^GIT_COMMITTER_NAME$",
  "^GSC_SERVICE_ACCOUNT_JSON$",
  "^HOME$",
  "^INCLUDE_CLOSED$",
  "^ISSUE_BODY$",
  "^ISSUE_LABELS$",
  "^ISSUE_NUMBER$",
  "^ISSUE_TITLE$",
  "^IS_DRAFT_PR$",
  "^LANGFUSE_BASE_URL$",
  "^LANGFUSE_PUBLIC_KEY$",
  "^LANGFUSE_RELEASE_ROUTE$",
  "^LANGFUSE_SECRET_KEY$",
  "^LH_STATIC_DIST_DIR$",
  "^NEEDS_JSON$",
  "^PATH$",
  "^PRISMA_CONNECTION_LIMIT$",
  "^PR_BODY$",
  "^PR_BUDGET_OVERRIDE$",
  "^PR_BUDGET_QUEUED_RUNS$",
  "^PR_NUMBER$",
  "^REPORT_FILE$",
  "^RIALTO_CHANGESET_BASE$",
  "^ROUTINE_WORKTREE_DIR$",
  "^RUN_ID$",
  "^RUN_URL$",
  "^SENTRY_ACCESS_TOKEN$",
  "^SENTRY_AUTH_TOKEN$",
  "^SENTRY_DSN$",
  "^SENTRY_ENVIRONMENT$",
  "^SENTRY_ORG$",
  "^SENTRY_PROJECT$",
  "^SENTRY_RELEASE$",
  "^SHA$",
  "^SHADOW_DATABASE_URL$",
  "^STALE_HOURS$",
  "^STORYBOOK_GATE_RUN_FILE$",
  "^VISUAL_OUTCOME$",
  "^VISUAL_SUITE$",
  "^npm_package_version$",
];

export default [
  ...baseConfig,
  {
    plugins: {
      turbo,
    },
    rules: {
      // ADR-077 rule 8 / #13725: fail lint on env reads not declared in
      // turbo.json (outside the exact CLI_ENV_ALLOWLIST above).
      // Workspace packages have their own eslint.config.js (flat config has no
      // cascade) and 492 additional service-runtime/test env reads; promoting
      // this to packages/config/eslint/base.js as "error" needs a scoped
      // allowList + per-package eslint-suppressions.json follow-up.
      "turbo/no-undeclared-env-vars": ["error", { allowList: CLI_ENV_ALLOWLIST }],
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
