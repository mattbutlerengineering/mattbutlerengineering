import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router";
import { Text } from "@mattbutlerengineering/rialto";
import { App, CallbackRedirect } from "./App.js";
import { NOT_FOUND_ROUTE_HANDLE } from "./not-found-route.js";

const PlaygroundPage = lazy(() =>
  import("./pages/PlaygroundPage.js").then((m) => ({ default: m.PlaygroundPage }))
);
const SharedSpecPage = lazy(() =>
  import("./pages/SharedSpecPage.js").then((m) => ({ default: m.SharedSpecPage }))
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage.js").then((m) => ({ default: m.NotFoundPage }))
);

function LoadingFallback() {
  return (
    <div
      style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}
    >
      <Text variant="body" color="secondary">
        Loading...
      </Text>
    </div>
  );
}

function page(node: ReactNode) {
  return <Suspense fallback={<LoadingFallback />}>{node}</Suspense>;
}

/**
 * Gen's route table. `basename` is `/gen` (applied by the router in
 * `main.tsx`), so these paths are app-relative: `/gen/s/:id` is `s/:id`.
 *
 * History, templates, and settings are panels inside the playground, not
 * URLs. An unknown path renders `NotFoundPage` instead of the landing.
 */
export const genRoutes: RouteObject[] = [
  {
    element: <App />,
    children: [
      { path: "callback", element: <CallbackRedirect /> },
      {
        index: true,
        element: page(<PlaygroundPage />),
      },
      {
        path: "s/:id",
        element: page(<SharedSpecPage />),
      },
      {
        path: "*",
        handle: NOT_FOUND_ROUTE_HANDLE,
        element: page(<NotFoundPage />),
      },
    ],
  },
];
