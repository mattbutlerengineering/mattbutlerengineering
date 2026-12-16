import { useEffect, type JSX } from "react";
import { useRouteError } from "react-router";
import { handleErrorBoundary } from "@mbe/sentry/react";
import { BrokenPage } from "./BrokenPage.js";
import { GuestSurface } from "../GuestSurface.js";
import styles from "./ErrorPage.module.css";

/**
 * The router's `errorElement`: a render crash or a lazy chunk that will not load. Without it React
 * Router shows its own "Unexpected Application Error", and the root ErrorBoundary never hears of it.
 *
 * It replaces the route's shell, so it is a `GuestSurface` of its own: without one the document
 * cannot scroll and a short screen clips the way out.
 */
export function RouteErrorPage(): JSX.Element {
  const error = useRouteError();

  useEffect(() => {
    handleErrorBoundary(error instanceof Error ? error : new Error(String(error)), {
      componentStack: "",
    });
  }, [error]);

  return (
    <GuestSurface>
      <main className={styles.standalone}>
        <BrokenPage />
      </main>
    </GuestSurface>
  );
}
