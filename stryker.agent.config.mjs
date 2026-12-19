/**
 * Stryker Mutation Testing Configuration — services/agent (#12668)
 *
 * Third scope of the mutation pilot, next to services/users (stryker.config.mjs)
 * and services/reservations (stryker.reservations.config.mjs). Covers the agent's
 * form-fill, conversation handoff, write-outcome, undo-window, confirmed-run
 * replay guard, and tool-support logic — the deterministic write-safety boundary
 * where a surviving mutant could put bad reservation values into staff forms or
 * misclassify a failed write.
 *
 * Reuses the users pilot's runner, plugin, mutator exclusions, thresholds and
 * timeouts (spread from stryker.config.mjs), so the silent-zero-tests failure
 * mode documented there is guarded by the same scripts/classify-mutation-run.mjs.
 * Only the scope differs: mutate globs, sandbox ignores, the narrowed vitest
 * config, and the report location (separate from reports/mutation/ and
 * reports/mutation-reservations/ so runs do not overwrite each other).
 *
 * Run: tools/mutation-testing/node_modules/.bin/stryker run stryker.agent.config.mjs
 * Measured baseline: 92.76% (538 killed / 580 graded, 41 survived, 1 timeout;
 * 1m09s wall-clock) against the 80% threshold.
 * Wired into .github/workflows/mutation-testing.yml as a third step of the
 * same job, which shares the Prisma client cache restored there. The step is
 * continue-on-error and reports to its own artifact and summary, so an agent
 * failure never changes the services/users result.
 */
import usersConfig from "./stryker.config.mjs";

export default {
  ...usersConfig,

  mutate: [
    // Deterministic form-fill and write-safety modules so one run fits cleanly
    // in the weekly workflow window without touching non-deterministic LLM paths.
    "services/agent/src/routes/gen-form-fill-tools.ts",
    "services/agent/src/routes/gen-agent-conversation-tools.ts",
    "services/agent/src/routes/gen-write-outcome.ts",
    "services/agent/src/routes/gen-undo-window.ts",
    "services/agent/src/routes/gen-confirmed-runs.ts",
    "services/agent/src/routes/gen-tool-support.ts",
  ],

  // Same exclusions as the users config, with the roles swapped: the agent tree
  // and its generated Prisma client must be in the sandbox, while users and
  // reservations must not.
  ignorePatterns: [
    ...usersConfig.ignorePatterns.filter(
      (pattern) =>
        pattern !== "services/agent/**" &&
        pattern !== "services/users/node_modules/**" &&
        // Transitive imports in services/agent may resolve the generated Prisma
        // client, which the sandbox must therefore carry (restored in CI).
        pattern !== "**/generated/**"
    ),
    "services/users/**",
    "services/agent/node_modules/**",
  ],

  vitest: {
    // Narrowed config: only the unit tests exercising the mutated modules.
    configFile: "services/agent/vitest.stryker.config.ts",
    related: false,
    dir: "services/agent",
  },

  jsonReporter: { fileName: "reports/mutation-agent/mutation.json" },
  htmlReporter: { fileName: "reports/mutation-agent/mutation.html" },
};
