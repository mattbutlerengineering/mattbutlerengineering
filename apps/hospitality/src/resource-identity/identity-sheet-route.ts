import type { RouteObject } from "react-router";

/**
 * The hide-the-text sheet's route. main.tsx registers it only under `import.meta.env.DEV`, so a
 * production build drops this module and the sheet chunk behind its lazy import.
 */
export function identitySheetRoutes(): RouteObject[] {
  return [
    {
      path: "dev/identity-sheet",
      HydrateFallback: () => null,
      lazy: async () => ({
        Component: (await import("./IdentityPage.js")).IdentityPage,
      }),
    },
  ];
}
