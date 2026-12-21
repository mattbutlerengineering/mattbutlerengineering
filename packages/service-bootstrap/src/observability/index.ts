/**
 * Internal barrel for the lightweight health / readiness / request-ID modules
 * folded in from the former observability package. Not part of the package's
 * public API (see ../index.ts) — only what sibling modules actually import.
 *
 * `initTelemetry` (`./sdk.js`) is deliberately NOT re-exported here: it pulls in
 * the OpenTelemetry SDK and Langfuse exporter (~150ms per cold module load),
 * while `start-service-server.ts` already lazy-imports `./sdk.js` dynamically
 * so `createServiceApp` callers never pay for OTel at import time.
 */
export { createRequestIdMiddleware } from "./request-id.js";
export { createReadinessTracker, registerStandardChecks } from "./readiness.js";
export type { StandardChecksOptions } from "./readiness.js";
export {
  buildJwksUrl,
  resolveJwksUrl,
  probeJwks,
  AUTH0_UNCONFIGURED_MESSAGE,
} from "./auth0-jwks.js";
export { errorRatePlugin_, createErrorRateHealthCheck } from "./error-rates.js";
export { createRateLimitMonitor } from "./rate-limit-monitor.js";
export type { RateLimitMonitor } from "./rate-limit-monitor.js";
