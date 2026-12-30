import nodeConfig from "@mbe/config/eslint/node";

export default [
  ...nodeConfig,
  {
    // @mbe/api-client uses standard fetch + Web APIs — Node 18+ compatible.
    // The node ESLint preset flags it as "frontend-only" to prevent use in
    // backend services (Fastify); that guard does not apply to the CLI tool.
    rules: {
      "no-restricted-imports": "off",
      // CLI stdout output is the product — console.log is the interface here.
      // (Surface extension approved in #3402 audit; base bans bare console.log.)
      "no-console": "off",
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.name=/^(Number|parseFloat|parseInt)$/][arguments.0.object.name='options']",
          message:
            "Number(options.x) turns '80%' into NaN, which every comparison reads as false. Validate the value and reject it (see src/number-options.ts).",
        },
        {
          selector:
            "CallExpression[callee.property.name='option'] > Identifier[name=/^(Number|parseFloat|parseInt)$/]",
          message:
            "Commander calls the parser with (value, default), so parseInt reads the default as a number base. Use src/number-options.ts.",
        },
      ],
    },
  },
];
