import serviceConfig from "@mbe/config/eslint/service";

export default [
  ...serviceConfig,
  {
    ignores: ["src/generated/**"],
  },
  {
    files: ["src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Property[key.name=/^_(max|min|avg|sum)$/] Property[key.name='estimatedWaitMinutes']",
          message:
            "The stored estimate is the quote from when the party joined. Read live estimates with waitlistService.withLiveEstimates (#14655).",
        },
      ],
    },
  },
  {
    // Scoped to the two files mbe-auditor's perf lens found doing a per-table
    // read in a `for...of` over an array (combinationStillTakes, satLast): one
    // round trip per table instead of one batched findMany/IN query. Scoped
    // here, not repo-wide, because other loops in this service intentionally
    // read once per venue to switch RLS context (e.g. group-guest-consent.ts)
    // — a real per-iteration need these two files do not have. Only
    // `ForOfStatement` (iterating a known array), not plain `ForStatement`:
    // book-slot.ts's `for (;;)` look-past-departed-parties retry loop needs a
    // fresh findFirst each pass and cannot be batched.
    files: ["src/services/book-slot.ts", "src/services/table.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ForOfStatement AwaitExpression CallExpression[callee.property.name=/^(findFirst|findUnique)$/], ForOfStatement AwaitExpression TaggedTemplateExpression[tag.property.name='$queryRaw'], ForOfStatement AwaitExpression CallExpression[callee.name='satLast']",
          message:
            "Per-iteration findFirst/findUnique/$queryRaw (or satLast) re-introduces the N+1 fixed here (mbe-auditor perf audit). Batch it: findMany({ where: { id: { in: [...] } } }) or an IN (...) query, reduced in JS.",
        },
      ],
    },
  },
];
