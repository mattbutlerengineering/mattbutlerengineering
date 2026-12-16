import type { RouteObject } from "react-router";

/**
 * The hide-the-text sheet's route. main.tsx registers it only under `import.meta.env.DEV`, so a
 * production build drops this module and the sheet chunk behind its lazy import.
 */
export function identitySheetRoutes(): RouteObject[] {
  return [
    {
      path: "dev/identity-sheet",
      lazy: async () => ({
        Component: (await import("./IdentitySheet.js")).IdentitySheet,
      }),
    },
    // Three-direction mock of concept stickers (ADR-045 rule 12, #12472); same dev-only gate.
    {
      path: "dev/icon-sheet",
      lazy: async () => ({
        Component: (await import("./concept-mock/ConceptMockSheet.js")).ConceptMockSheet,
      }),
    },
  ];
}
