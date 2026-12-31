import * as Sentry from "@sentry/react";
import type { ErrorInfo } from "react";
import { UNKNOWN_BUILD } from "./build-info.js";
import { resolveConfig } from "./config.js";
import { pathOnly, redactSignal } from "./redact.js";

/**
 * Structural error type accepted by reportApiError.
 * Any object with statusCode and message satisfies this — including ApiClientError.
 */
export interface ReportableApiError {
  readonly statusCode: number;
  readonly message: string;
  readonly method?: string;
  readonly path?: string;
}

/**
 * Structural shape of `@mbe/api-client`'s ApiValidationError (a response failed
 * its zod schema). It has no statusCode, so it is discriminated by `name`.
 * Structural because @mbe/sentry does not depend on @mbe/api-client.
 */
export interface ReportableValidationError {
  readonly name: "ApiValidationError";
  readonly message: string;
  readonly method?: string;
  readonly path?: string;
  readonly error: { readonly issues: readonly unknown[] };
}

function isValidationError(
  error: ReportableApiError | ReportableValidationError
): error is ReportableValidationError {
  return "name" in error && error.name === "ApiValidationError";
}

export interface InitOptions {
  readonly appName: string;
  readonly dsn: string;
  /**
   * Browser callers pass `import.meta.env.MODE`: `process.env` does not exist
   * in a Vite bundle, so resolveConfig() cannot see the build mode there.
   */
  readonly environment?: string;
}

export function initSentry(options: InitOptions): void {
  const config = resolveConfig(options.dsn);
  if (!config.enabled) {
    return;
  }

  // Playwright and other WebDriver sessions set navigator.webdriver. Their
  // deliberate failure-path mocks (e.g. "Server said no." 500s) are not
  // production defects, so never report from them (#8282, #8281).
  const nav = (globalThis as { navigator?: { webdriver?: boolean } }).navigator;
  if (nav?.webdriver === true) {
    return;
  }

  // A local dev server (Vite MODE "development") must not report: HMR
  // removeChild noise reached the production project (#15440).
  if (options.environment === "development") {
    return;
  }

  Sentry.init({
    dsn: config.dsn,
    environment: options.environment ?? config.environment,
    // An own `release: undefined` key would override the SDK's default, which
    // reads the SENTRY_RELEASE global that sentryVitePlugin injects into the
    // bundle — so only pass release when one was actually resolved.
    ...(config.release !== UNKNOWN_BUILD && { release: config.release }),
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    integrations: [],
    // Same redaction policy as the Node init: credentials never leave the browser.
    beforeSend: (event) => redactSignal(event) as Sentry.ErrorEvent,
  });

  Sentry.setTag("app", options.appName);
}

export function handleErrorBoundary(error: Error, errorInfo: ErrorInfo): void {
  Sentry.withScope((scope) => {
    scope.setExtra("componentStack", errorInfo.componentStack);
    Sentry.captureException(error);
  });
}

/**
 * Report an API client error to Sentry with severity classification.
 *
 * - 5xx → captureException (error-level breadcrumb)
 * - 401/403 → captureMessage with "warning" severity
 * - Other 4xx → breadcrumb only
 * - Response-schema validation failure (server/client contract drift) →
 *   captureException with method, path and zod issues
 */
export function reportApiError(error: ReportableApiError | ReportableValidationError): void {
  const safePath = error.path !== undefined ? pathOnly(error.path) : undefined;

  if (isValidationError(error)) {
    Sentry.withScope((scope) => {
      scope.setContext("apiValidation", {
        method: error.method,
        path: safePath,
        issues: error.error.issues,
      });
      Sentry.captureException(error);
    });
    return;
  }

  const code = error.statusCode;

  Sentry.addBreadcrumb({
    category: "api",
    message: `${error.method} ${safePath} → ${code}`,
    level: code >= 500 ? "error" : "warning",
    data: { statusCode: code, method: error.method, path: safePath },
  });

  if (code >= 500) {
    Sentry.captureException(error);
  } else if (code === 401 || code === 403) {
    Sentry.captureMessage(error.message, "warning");
  }
}

/**
 * Report an error a caller handles by degrading (returning a fallback) rather
 * than surfacing it. The `degraded` tag names the feature, so a dead surface
 * shows up as a Sentry issue instead of a silent fallback. Network failures
 * and non-auth 4xx responses never reach `reportApiError` as exceptions, so a
 * catch that falls back must report for itself.
 */
export function reportHandledError(error: unknown, feature: string): void {
  Sentry.withScope((scope) => {
    scope.setTag("degraded", feature);
    Sentry.captureException(error);
  });
}
