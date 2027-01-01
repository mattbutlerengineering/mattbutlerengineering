import * as Sentry from "@sentry/node";
import fp from "fastify-plugin";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { pathOnly, redactSignal } from "./redact.js";
import { resolveConfig } from "./config.js";
import { exemptHeartbeatFromDedupe, HEARTBEAT_REQUEST_ID_PREFIX } from "./heartbeat-dedupe.js";

/**
 * Minimal user shape expected by Sentry context.
 * The actual `request.user` is populated by @mbe/auth's Fastify plugin at runtime
 * and typed via module augmentation in consuming services.
 */
interface SentryUser {
  readonly id: string;
  readonly email?: string;
}

/**
 * Type guard: checks whether an unknown value conforms to the SentryUser shape.
 */
function isSentryUser(value: unknown): value is SentryUser {
  return (
    value != null &&
    typeof value === "object" &&
    "id" in value &&
    typeof (value as SentryUser).id === "string"
  );
}

/**
 * Safely extracts user from request without depending on @mbe/auth types.
 * At runtime, request.user is set by the auth plugin when a valid JWT is present.
 */
function getRequestUser(request: FastifyRequest): SentryUser | undefined {
  // The user property is added at runtime by @mbe/auth's Fastify plugin.
  // We extract it through an intersection type to avoid module augmentation conflicts.
  const { user } = request as FastifyRequest & { user?: unknown };
  return isSentryUser(user) ? user : undefined;
}

export interface InitOptions {
  readonly serviceName: string;
}

/** Marker added to reply after error handler captures the exception. */
interface SentryReplyMeta {
  readonly __sentryErrorCaptured?: boolean;
}

export function initSentry(options: InitOptions): void {
  const config = resolveConfig(process.env.SENTRY_DSN);
  if (!config.enabled) {
    return;
  }

  // A local dev server must not report: matches the browser guard in
  // react.ts (#15440), which this entry point lacked.
  if (config.environment === "development") {
    return;
  }

  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    serverName: options.serviceName,
    // Sentry v11 removed `skipOpenTelemetrySetup` and replaced it with
    // `enableOpenTelemetrySetup`, which defaults to `false` -- the SDK already
    // does not register its own tracer provider (SentrySpanProcessor,
    // SentryPropagator, SentryContextManager, SentrySampler) unless opted in.
    // Omitting the option now gets the same behavior the old `true` value did.
    //
    // Load-bearing, not belt-and-braces, as of v11: Sentry's Fastify integration
    // moved out of the tracing-only integration set into the always-on base
    // defaults, so it is present even with no `tracesSampleRate` configured.
    // Measured against the installed SDK: `getDefaultIntegrations({})` -> 24
    // integrations, Fastify present (v10: 17, Fastify absent). Without this
    // filter, Sentry's Fastify integration decorates the request with
    // `opentelemetry`, which @mbe/service-bootstrap's telemetry's FastifyOtelInstrumentation has
    // already decorated, so Fastify throws FST_ERR_DEC_ALREADY_PRESENT during
    // boot and the container exits non-zero. Filtering by name rather than
    // replacing the list wholesale keeps future Sentry defaults arriving.
    // The daily heartbeat's marked events must also bypass Dedupe (see
    // heartbeat-dedupe.ts); ordinary events keep the default dedupe.
    integrations: (defaults) =>
      exemptHeartbeatFromDedupe(defaults.filter((integration) => integration.name !== "Fastify")),
    // Sentry v11 flipped every `dataCollection` category from opt-in (gated
    // on the now-removed `sendDefaultPii`, which defaulted to not collecting)
    // to on-by-default. Measured directly from both versions'
    // resolveDataCollectionOptions.js: v10 with `sendDefaultPii` unset
    // resolved to nothing collected (userInfo/cookies/httpHeaders/
    // urlQueryParams/httpBodies/databaseQueryData all off); v11's unset
    // defaults are all "collect everything". Pinning this reproduces the
    // pre-bump posture instead of silently inheriting the SDK's new default.
    // This package's model is explicit capture (setSentryContext's
    // setUser/setTag, scope.setTag("requestId", ...)) plus the shared
    // redaction policy below, not "collect everything, filter known-bad
    // keys" -- redactSignal only recognizes credential-shaped values, not
    // arbitrary PII inside a generic request/response body.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      genAI: { inputs: false, outputs: false },
    },
    // Every event is walked by the shared redaction policy before it leaves the
    // process, so a credential can never reach Sentry.io. The policy is owned by
    // @mbe/service-bootstrap's telemetry so one rule governs every outbound signal — no exporter
    // re-implements it locally.
    beforeSend: (event) => redactSignal(event) as Sentry.ErrorEvent,
    // Deliberately NOT `tracesSampleRate: 0`. To Sentry, a DEFINED rate means
    // "tracing is configured", which pulls in tracing-only integrations on top
    // of the base defaults -- 24 become 54, among them Prisma, Postgres, Redis
    // and Kafka (Fastify is already present either way, see above). Measured
    // against the installed SDK: { tracesSampleRate: 0 } -> 54 integrations.
    // Omitting the key is what actually disables tracing; `0` only sampled none
    // of it while still loading every instrumentation. Tracing is owned by
    // @mbe/service-bootstrap's telemetry's own OTel SDK and is out of scope for this run
    // (M2/M3, deferred).
  });
}

/**
 * Attaches request metadata and user context to Sentry scope.
 */
function setSentryContext(scope: Sentry.Scope, request: FastifyRequest): void {
  scope.setTag("method", request.method);
  scope.setTag("url", pathOnly(request.url));
  scope.setTag("requestId", request.id ?? "unknown");

  const user = getRequestUser(request);
  if (user?.id) {
    scope.setUser({ id: user.id, email: user.email });
  }
}

/**
 * Captures a status-only event. `captureMessage` attaches a synthetic stack of
 * the onResponse hook, so without a fingerprint Sentry groups every status and
 * route into one issue (#15438). The route pattern keeps ids out of the key.
 */
function captureHttpStatus(
  request: FastifyRequest,
  status: number,
  level: "error" | "warning"
): void {
  // The daily heartbeat gets its own issue, and triage recognizes it by the
  // marker in the title (scripts/sentry-triage-heartbeat.mjs).
  const heartbeat = String(request.id).startsWith(HEARTBEAT_REQUEST_ID_PREFIX)
    ? [HEARTBEAT_REQUEST_ID_PREFIX]
    : [];
  const message = `HTTP ${status}: ${request.method} ${pathOnly(request.url)}`;

  Sentry.withScope((scope) => {
    setSentryContext(scope, request);
    scope.setLevel(level);
    scope.setFingerprint([
      "http-response",
      String(status),
      request.method,
      request.routeOptions?.url ?? "unmatched",
      ...heartbeat,
    ]);
    Sentry.captureMessage([message, ...heartbeat.map((marker) => `(${marker})`)].join(" "));
  });
}

/**
 * Reports an unhandled 5xx error to Sentry as a real exception (stack + type) and
 * flags the reply so the onResponse fallback does not capture it a second time.
 * Called by the service's single error handler (@mbe/service-bootstrap's
 * errorHandlerPlugin, ADR-008); this module never claims the handler slot itself.
 * A no-op in effect when Sentry was never initialised (no SENTRY_DSN).
 * 4xx errors are skipped: the onResponse hook owns the notable-4xx policy.
 */
export function captureRequestError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): void {
  const { statusCode } = error as { statusCode?: number };
  if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) return;

  Sentry.withScope((scope) => {
    setSentryContext(scope, request);
    scope.setTag("handled", "true");
    Sentry.captureException(error);
  });

  // Flag reply so onResponse hook doesn't double-capture this error
  (reply as unknown as Record<string, unknown>).__sentryErrorCaptured = true;
}

/**
 * Reports an error the caller handled (logged and carried on) rather than
 * returned as a 5xx, such as a detached background effect. Each context entry
 * becomes a tag, so keep values low-cardinality. A no-op in effect when Sentry
 * was never initialised (no SENTRY_DSN).
 */
export function captureHandledError(error: unknown, context: Record<string, string>): void {
  Sentry.withScope((scope) => {
    for (const [key, value] of Object.entries(context)) scope.setTag(key, value);
    Sentry.captureException(error);
  });
}

export interface UserFeedback {
  readonly message: string;
  /** Optional reply-to address the reporter chose to give. */
  readonly email?: string;
  /** Each entry becomes a tag, so keep values low-cardinality. */
  readonly tags: Readonly<Record<string, string>>;
}

/** True once `initSentry` configured a client (a DSN was present). */
export function isSentryActive(): boolean {
  return Sentry.getClient() !== undefined;
}

/**
 * Sends a Sentry User Feedback event. Fire-and-forget like every capture; a
 * no-op in effect when Sentry was never initialised (no SENTRY_DSN).
 */
export function captureUserFeedback(feedback: UserFeedback): void {
  // Feedback events (type "feedback") never reach beforeSend in @sentry/core,
  // so the shared redaction policy runs here instead.
  const safe = redactSignal(feedback) as UserFeedback;
  Sentry.withScope((scope) => {
    for (const [key, value] of Object.entries(safe.tags)) scope.setTag(key, value);
    Sentry.captureFeedback({
      message: safe.message,
      ...(safe.email ? { email: safe.email } : {}),
    });
  });
}

export const sentryFastifyPlugin = fp(
  async function sentryPlugin(fastify: FastifyInstance) {
    const config = resolveConfig(process.env.SENTRY_DSN);
    if (!config.enabled) {
      return;
    }

    // 4xx statuses that indicate unexpected server-side issues worth tracking
    const NOTABLE_4XX = new Set([409, 422, 429]);

    // Response Hook for status-based logging (catches manual code(4xx).send())
    fastify.addHook("onResponse", async (request, reply) => {
      const status = reply.statusCode;
      const path = pathOnly(request.url);

      // GET /ready legitimately answers 503 while a dependency check (DB,
      // JWKS) is transiently failing or the service is still starting up
      // (@mbe/service-bootstrap's readiness-routes.ts) — that's the endpoint
      // doing its job, not an application error. Without this guard every
      // routine not-ready response was reported to Sentry as an error with
      // no actionable diagnostic (Sentry issue 7708625103).
      if (path === "/ready") return;

      if (status >= 500 && !(reply as unknown as SentryReplyMeta).__sentryErrorCaptured) {
        // Only capture 5xx if not already captured by the error handler
        captureHttpStatus(request, status, "error");
      } else if (status >= 400 && status < 500 && NOTABLE_4XX.has(status)) {
        // Only capture notable 4xx — skip expected client errors (400, 401, 403, 404)
        captureHttpStatus(request, status, "warning");
      }
    });
  },
  { name: "sentry-error-handler" }
);
