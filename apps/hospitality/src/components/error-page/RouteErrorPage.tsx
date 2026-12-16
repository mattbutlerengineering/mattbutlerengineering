import { useEffect, type JSX } from "react";
import { useRouteError } from "react-router";
import { handleErrorBoundary } from "@mbe/sentry/react";
import { BrokenPage } from "./BrokenPage.js";
import styles from "./ErrorPage.module.css";

/**
 * The router's `errorElement`: a render crash or a lazy chunk that will not load. Without it React
 * Router shows its own "Unexpected Application Error", and the root ErrorBoundary never hears of it.
 */
export function RouteErrorPage(): JSX.Element {
  const error = useRouteError();

  useEffect(() => {
    handleErrorBoundary(error instanceof Error ? error : new Error(String(error)), {
      componentStack: "",
    });
  }, [error]);

  return (
    <main className={styles.standalone}>
      <BrokenPage />
    </main>
  );
}
