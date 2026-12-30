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
      ],
    },
  },
];
