import serviceConfig from "@mbe/config/eslint/service";

export default [
  ...serviceConfig,
  {
    ignores: ["src/generated/**"],
  },
];
