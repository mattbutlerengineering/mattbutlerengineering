/**
 * Stryker Mutation Testing Configuration — services/agent (#12668)
 *
 * Third scope of the mutation pilot, next to services/users (stryker.config.mjs)
 * and services/reservations (stryker.reservations.config.mjs). The chat's
 * form-fill write path (party size, time, notes written into staff forms on the
 * operator's behalf) lives here and had never had a mutant generated against it.
 *
 * Reuses the users pilot's runner, plugin, mutator exclusions, thresholds and
 * timeouts (spread from stryker.config.mjs), so the silent-zero-tests failure
 * mode documented there is guarded by the same scripts/classify-mutation-run.mjs.
 * Only the scope differs: mutate globs, sandbox ignores, the vitest config, and
 * the report location.
 *
 * Scoped to the form-fill and write-outcome modules, not the whole service: the
 * full agent suite (~100 test files, many calling buildApp()) cannot run once per
 * mutant inside the workflow's window, and the LLM-calling code paths are
 * non-deterministic by design. Widen the globs below deliberately, one module at
 * a time, as survivors are triaged.
 *
 * Run: tools/mutation-testing/node_modules/.bin/stryker run stryker.agent.config.mjs
 * Wired into .github/workflows/mutation-testing.yml as a step of the same job.
 * The step is continue-on-error and reports to its own artifact and summary, so
 * an agent failure never changes the services/users result.
 */
import usersConfig from "./stryker.config.mjs";

export default {
  ...usersConfig,

  mutate: [
    "services/agent/src/routes/gen-form-fill-tools.ts",
    "services/agent/src/routes/gen-form-fill.ts",
    "services/agent/src/routes/gen-write-outcome.ts",
    "services/agent/src/routes/gen-reservation-changes.ts",
  ],

  // Same exclusions as the users config, with the roles swapped: the agent
  // tree must be in the sandbox, the users and reservations trees must not.
  ignorePatterns: [
    ...usersConfig.ignorePatterns.filter(
      (pattern) =>
        pattern !== "services/agent/**" &&
        pattern !== "services/users/node_modules/**" &&
        // The agent tests may import the generated Prisma client, which the
        // sandbox must therefore carry (the workflow restores it before the run).
        pattern !== "**/generated/**"
    ),
    "services/users/**",
    "services/reservations/**",
    "services/agent/node_modules/**",
  ],

  vitest: {
    // Narrowed config: only the tests for the mutated files.
    configFile: "services/agent/vitest.stryker.config.ts",
    related: false,
    dir: "services/agent",
  },

  jsonReporter: { fileName: "reports/mutation-agent/mutation.json" },
  htmlReporter: { fileName: "reports/mutation-agent/mutation.html" },
};
