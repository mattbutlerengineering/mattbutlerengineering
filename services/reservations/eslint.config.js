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
];
