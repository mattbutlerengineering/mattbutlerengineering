import serviceConfig from "@mbe/config/eslint/service";

export default [
  ...serviceConfig,
  {
    ignores: ["src/generated/**"],
  },
  {
    files: ["src/**/*.ts"],
    ignores: ["src/generated/**", "src/**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='upsert'] Property[key.name='update'] > ObjectExpression[properties.length=0]",
          message:
            "Prisma runs an upsert with an empty update as SELECT then INSERT, so concurrent calls throw P2002. Catch it and retry, then disable this line.",
        },
        {
          selector:
            "CallExpression[callee.property.name='setHours'][arguments.length=4][arguments.0.value=0][arguments.1.value=0][arguments.2.value=0][arguments.3.value=0]",
          message:
            "setHours(0, 0, 0, 0) truncates to local midnight, which drifts by the server's UTC offset. A day/month boundary compared against a Prisma timestamp (stored UTC) must use Date.UTC(...) or setUTCHours (#15443).",
        },
      ],
    },
  },
];
