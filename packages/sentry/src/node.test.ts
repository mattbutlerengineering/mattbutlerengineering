import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  mockSentryInit,
  mockWithScope,
  mockCaptureException,
  mockCaptureMessage,
  mockCaptureFeedback,
  mockGetClient,
} = vi.hoisted(() => ({
  mockSentryInit: vi.fn(),
  mockWithScope: vi.fn(),
  mockCaptureException: vi.fn(),
  mockCaptureMessage: vi.fn(),
  mockCaptureFeedback: vi.fn(),
  mockGetClient: vi.fn(),
}));

vi.mock("@sentry/node", () => ({
  init: mockSentryInit,
  withScope: mockWithScope,
  captureException: mockCaptureException,
  captureMessage: mockCaptureMessage,
  captureFeedback: mockCaptureFeedback,
  getClient: mockGetClient,
}));

import {
  captureHandledError,
  captureRequestError,
  captureUserFeedback,
  initSentry,
  isSentryActive,
} from "./node.js";

// Helper to build a fake Fastify instance for plugin testing
function buildFakeFastify() {
  const hooks: Record<string, ((...args: unknown[]) => unknown)[]> = {};

  const fastify = {
    addHook: vi.fn((hookName: string, fn: (...args: unknown[]) => unknown) => {
      hooks[hookName] = hooks[hookName] ?? [];
      hooks[hookName].push(fn);
    }),
    setErrorHandler: vi.fn(),
    getHook: (name: string) => hooks[name] ?? [],
  };

  return fastify;
}

function buildFakeRequest(overrides: Record<string, unknown> = {}) {
  return {
    method: "GET",
    url: "/api/v1/test",
    id: "req-123",
    headers: {},
    ...overrides,
  };
}

function buildFakeReply(statusCode = 200) {
  const reply = {
    statusCode,
    status: vi.fn().mockReturnThis(),
    send: vi.fn(),
    __sentryErrorCaptured: false,
  };
  return reply;
}

describe("initSentry (node)", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    savedEnv.SENTRY_DSN = process.env.SENTRY_DSN;
    savedEnv.NODE_ENV = process.env.NODE_ENV;
    savedEnv.SENTRY_ENVIRONMENT = process.env.SENTRY_ENVIRONMENT;
    delete process.env.SENTRY_DSN;
    // Sane default for tests that aren't about environment gating itself;
    // the dev-guard test below overrides it.
    process.env.NODE_ENV = "production";
    delete process.env.SENTRY_ENVIRONMENT;
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it("does NOT call Sentry.init when SENTRY_DSN is unset", () => {
    initSentry({ serviceName: "my-service" });
    expect(mockSentryInit).not.toHaveBeenCalled();
  });

  it("does NOT call Sentry.init when SENTRY_DSN is empty string", () => {
    process.env.SENTRY_DSN = "";
    initSentry({ serviceName: "my-service" });
    expect(mockSentryInit).not.toHaveBeenCalled();
  });

  it("calls Sentry.init with correct config when DSN is set", () => {
    process.env.SENTRY_DSN = "https://key@sentry.io/123";
    process.env.NODE_ENV = "production";

    initSentry({ serviceName: "my-service" });

    expect(mockSentryInit).toHaveBeenCalledTimes(1);
    const callArg = mockSentryInit.mock.calls[0]?.[0];
    expect(callArg.dsn).toBe("https://key@sentry.io/123");
    expect(callArg.serverName).toBe("my-service");
    expect(callArg.environment).toBe("production");
  });

  it("does NOT call Sentry.init when NODE_ENV is development (#15440)", () => {
    process.env.SENTRY_DSN = "https://key@sentry.io/123";
    process.env.NODE_ENV = "development";

    initSentry({ serviceName: "my-service" });

    expect(mockSentryInit).not.toHaveBeenCalled();
  });

  it("does not opt in to Sentry's own OpenTelemetry tracer provider setup", () => {
    // v11 renamed `skipOpenTelemetrySetup` to `enableOpenTelemetrySetup`, which
    // defaults to `false` -- the SDK already skips registering its own tracer
    // provider (SentrySpanProcessor/SentryPropagator/SentryContextManager/
    // SentrySampler) unless explicitly opted in. Asserting the absence is the
    // fix: omitting the option now gets the same behavior the old `true` value
    // did under v10.
    process.env.SENTRY_DSN = "https://key@sentry.io/123";

    initSentry({ serviceName: "my-service" });

    const callArg = mockSentryInit.mock.calls[0]?.[0];
    expect(callArg.enableOpenTelemetrySetup).toBeUndefined();
    expect("skipOpenTelemetrySetup" in callArg).toBe(false);
  });

  it("pins dataCollection to the pre-v11 restrictive baseline", () => {
    // Sentry v11 flipped every `dataCollection` category from opt-in (gated on
    // the now-removed `sendDefaultPii`, which defaulted to not collecting) to
    // on-by-default -- confirmed by reading both versions'
    // resolveDataCollectionOptions.js directly: v10 with `sendDefaultPii`
    // unset resolved userInfo/cookies/httpHeaders/urlQueryParams/httpBodies/
    // databaseQueryData all to "nothing collected"; v11 resolves the same
    // unset options to "collect everything" (`DEFAULTS` is all `true`/full
    // category lists). Left unset, this would make the SDK start
    // auto-attaching cookies, request/response bodies, and query params to
    // every captured event -- data this package's own model never asked for.
    // This package's model is explicit capture (setSentryContext's
    // setUser/setTag, scope.setTag("requestId", ...)) plus the shared
    // redaction policy in beforeSend, not "collect everything, filter known-
    // bad keys" -- redactSignal only knows credential-shaped values, not
    // arbitrary PII inside a generic request/response body. Pinning this
    // keeps the pre-bump behavior instead of inheriting whatever the next
    // Sentry release decides "collect everything" means.
    process.env.SENTRY_DSN = "https://key@sentry.io/123";

    initSentry({ serviceName: "my-service" });

    const callArg = mockSentryInit.mock.calls[0]?.[0];
    expect(callArg.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      genAI: { inputs: false, outputs: false },
    });
  });

  it("leaves tracing unconfigured so Sentry loads no auto-performance instrumentation", () => {
    // This asserts an ABSENCE, and the absence is the fix. `tracesSampleRate: 0`
    // reads to Sentry as "tracing is configured" and pulls in
    // getAutoPerformanceIntegrations(): measured against the installed SDK,
    // getDefaultIntegrations({}) returns 17 with no Fastify, while
    // getDefaultIntegrations({ tracesSampleRate: 0 }) returns 44 including
    // Fastify, Prisma, Postgres, Redis and Kafka. Sentry's Fastify
    // instrumentation decorates the request with `opentelemetry`, which
    // @mbe/service-bootstrap's telemetry's FastifyOtelInstrumentation has already decorated, so
    // both active means FST_ERR_DEC_ALREADY_PRESENT at boot and a container that
    // exits non-zero. Setting any number here -- including 0 -- reintroduces that.
    process.env.SENTRY_DSN = "https://key@sentry.io/123";

    initSentry({ serviceName: "my-service" });

    const callArg = mockSentryInit.mock.calls[0]?.[0];
    expect(callArg.tracesSampleRate).toBeUndefined();
    expect("tracesSampleRate" in callArg).toBe(false);
  });

  it("drops Sentry's own Fastify integration so it cannot double-decorate the request", () => {
    // Regression test for a boot crash that only became reachable once a DSN
    // actually existed. @mbe/service-bootstrap's telemetry registers @fastify/otel's
    // FastifyOtelInstrumentation, which decorates the request with
    // `opentelemetry`; Sentry's built-in Fastify integration decorates the same
    // property, so with both active Fastify throws
    // FST_ERR_DEC_ALREADY_PRESENT ("The decorator 'opentelemetry' has already
    // been added!") during boot and the container exits non-zero. For the five
    // months SENTRY_DSN was unset this was unreachable, because initSentry
    // returned before Sentry.init ran -- the first deploy that supplied a DSN
    // is what surfaced it (DO deployments 8472219d / c32bc32c / efae89ca,
    // 2026-09-02).
    process.env.SENTRY_DSN = "https://key@sentry.io/123";

    initSentry({ serviceName: "my-service" });

    const integrations = mockSentryInit.mock.calls[0]?.[0]?.integrations;
    expect(integrations).toBeTypeOf("function");

    const defaults = [{ name: "Http" }, { name: "Fastify" }, { name: "Console" }];
    const resolved = integrations(defaults) as { name: string }[];

    // The others must survive: the fix is removing one colliding integration,
    // not disabling Sentry's defaults wholesale.
    expect(resolved.map((entry) => entry.name)).toEqual(["Http", "Console"]);
  });

  it("wires the heartbeat exemption into the Dedupe integration", () => {
    process.env.SENTRY_DSN = "https://key@sentry.io/123";
    initSentry({ serviceName: "my-service" });

    const integrations = mockSentryInit.mock.calls[0]?.[0]?.integrations;
    const processEvent = vi.fn((event: unknown) => event);
    const [dedupe] = integrations([{ name: "Dedupe", processEvent }]) as {
      processEvent: (event: unknown) => unknown;
    }[];

    dedupe?.processEvent({ tags: { requestId: "mbe-round-trip-1" } });
    expect(processEvent).not.toHaveBeenCalled();
    dedupe?.processEvent({ tags: { requestId: "req-1" } });
    expect(processEvent).toHaveBeenCalledTimes(1);
  });

  it("redacts credentials from events before they leave the process", () => {
    process.env.SENTRY_DSN = "https://key@sentry.io/123";

    initSentry({ serviceName: "my-service" });

    const beforeSend = mockSentryInit.mock.calls[0]?.[0]?.beforeSend;
    expect(beforeSend).toBeTypeOf("function");

    const event = {
      request: {
        url: "https://api.example.com/api/v1/tables?venueId=v_123",
        headers: { authorization: "Bearer abc.def.ghi", "x-request-id": "req_1" },
      },
    };

    const sent = beforeSend(event) as typeof event;

    expect(sent.request.headers.authorization).toBe("[redacted]");
    expect(sent.request.headers["x-request-id"]).toBe("req_1");
    expect(sent.request.url).toBe("https://api.example.com/api/v1/tables?venueId=v_123");
  });
});

describe("sentryFastifyPlugin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function setupPlugin(dsn: string | undefined) {
    // We dynamically re-import to get a fresh reference each time for env isolation
    vi.stubEnv("SENTRY_DSN", dsn ?? "");
    const { sentryFastifyPlugin } = await import("./node.js");
    const fakeFastify = buildFakeFastify();

    // The plugin is wrapped by fastify-plugin; call the inner fn directly
    await (sentryFastifyPlugin as unknown as (f: typeof fakeFastify) => Promise<void>)(fakeFastify);

    return fakeFastify;
  }

  it("registers no hooks when DSN is not set", async () => {
    const fakeFastify = await setupPlugin(undefined);
    expect(fakeFastify.addHook).not.toHaveBeenCalled();
  });

  it("never claims the error-handler slot (errorHandlerPlugin owns it, ADR-008)", async () => {
    const fakeFastify = await setupPlugin("https://key@sentry.io/123");
    expect(fakeFastify.setErrorHandler).not.toHaveBeenCalled();
  });

  it("registers an onResponse hook when DSN is configured", async () => {
    const fakeFastify = await setupPlugin("https://key@sentry.io/123");
    expect(fakeFastify.addHook).toHaveBeenCalledWith("onResponse", expect.any(Function));
  });

  describe("captureRequestError", () => {
    const fakeScope = () => ({ setTag: vi.fn(), setUser: vi.fn(), setLevel: vi.fn() });
    const withFakeScope = (scope: ReturnType<typeof fakeScope>) =>
      mockWithScope.mockImplementation((fn: (s: typeof scope) => void) => fn(scope));

    it("captures a 5xx as an exception with its stack intact", () => {
      withFakeScope(fakeScope());
      const error = Object.assign(new Error("Something broke"), { statusCode: 500 });

      captureRequestError(error, buildFakeRequest() as never, buildFakeReply(500) as never);

      expect(mockCaptureException).toHaveBeenCalledTimes(1);
      expect(mockCaptureException).toHaveBeenCalledWith(error);
    });

    it("treats an error with no statusCode as a 500", () => {
      withFakeScope(fakeScope());
      const error = new Error("Unexpected");

      captureRequestError(
        error as never,
        buildFakeRequest() as never,
        buildFakeReply(500) as never
      );

      expect(mockCaptureException).toHaveBeenCalledWith(error);
    });

    it("treats an error with statusCode 0 as a 500", () => {
      withFakeScope(fakeScope());
      const error = Object.assign(new Error("Unexpected"), { statusCode: 0 });
      const reply = buildFakeReply(500);

      captureRequestError(error, buildFakeRequest() as never, reply as never);

      expect(mockCaptureException).toHaveBeenCalledWith(error);
      expect(reply.__sentryErrorCaptured).toBe(true);
    });

    it("does not capture 4xx errors and leaves the reply unflagged", () => {
      withFakeScope(fakeScope());
      const error = Object.assign(new Error("nope"), { statusCode: 404 });
      const reply = buildFakeReply(404);

      captureRequestError(error, buildFakeRequest() as never, reply as never);

      expect(mockCaptureException).not.toHaveBeenCalled();
      expect(reply.__sentryErrorCaptured).toBe(false);
    });

    it("sets scope tags from request", () => {
      const scope = fakeScope();
      withFakeScope(scope);
      const error = Object.assign(new Error("Boom"), { statusCode: 500 });
      const request = buildFakeRequest({ method: "POST", url: "/api/v1/things", id: "rid-1" });

      captureRequestError(error, request as never, buildFakeReply(500) as never);

      expect(scope.setTag).toHaveBeenCalledWith("method", "POST");
      expect(scope.setTag).toHaveBeenCalledWith("url", "/api/v1/things");
      expect(scope.setTag).toHaveBeenCalledWith("requestId", "rid-1");
    });

    it("sets user context when request.user has id", () => {
      const scope = fakeScope();
      withFakeScope(scope);
      const error = Object.assign(new Error("Boom"), { statusCode: 500 });
      const request = buildFakeRequest({ user: { id: "user-42", email: "a@b.com" } });

      captureRequestError(error, request as never, buildFakeReply(500) as never);

      expect(scope.setUser).toHaveBeenCalledWith({ id: "user-42", email: "a@b.com" });
    });

    it("does NOT set user context when request.user is absent", () => {
      const scope = fakeScope();
      withFakeScope(scope);
      const error = Object.assign(new Error("Boom"), { statusCode: 500 });

      captureRequestError(error, buildFakeRequest() as never, buildFakeReply(500) as never);

      expect(scope.setUser).not.toHaveBeenCalled();
    });

    it("marks reply as __sentryErrorCaptured to prevent double capture", () => {
      withFakeScope(fakeScope());
      const error = Object.assign(new Error("Boom"), { statusCode: 500 });
      const reply = buildFakeReply(500);

      captureRequestError(error, buildFakeRequest() as never, reply as never);

      expect(reply.__sentryErrorCaptured).toBe(true);
    });

    it("strips the query string from the url tag so capability tokens never reach Sentry", () => {
      const scope = fakeScope();
      withFakeScope(scope);
      const error = Object.assign(new Error("Boom"), { statusCode: 500 });
      const token = "d2FpdGxpc3Q6ZW50cnk6dmVudWU6MTIzNDU2OmFiY2RlZjAxMjM0NTY3ODk";
      const request = buildFakeRequest({ url: `/public/waitlist/status?token=${token}` });

      captureRequestError(error, request as never, buildFakeReply(500) as never);

      expect(scope.setTag).toHaveBeenCalledWith("url", "/public/waitlist/status");
      expect(JSON.stringify(scope.setTag.mock.calls)).not.toContain(token);
    });
  });

  describe("onResponse hook", () => {
    async function runHook(request: Record<string, unknown>, status: number) {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const hook = fakeFastify.getHook("onResponse")[0];
      if (!hook) throw new Error("expected an onResponse hook");
      const scope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (s: typeof scope) => void) => fn(scope));
      await hook(buildFakeRequest(request), buildFakeReply(status));
      return scope;
    }

    // Message events carry a synthetic stack of this hook, so without a
    // fingerprint Sentry puts every status and route in one issue (#15438).
    it.each([429, 502])("groups a %i by status, method and route pattern", async (status) => {
      const scope = await runHook(
        { url: "/api/v1/venues/v-1", routeOptions: { url: "/api/v1/venues/:id" } },
        status
      );

      expect(scope.setFingerprint).toHaveBeenCalledWith([
        "http-response",
        String(status),
        "GET",
        "/api/v1/venues/:id",
      ]);
    });

    it("groups requests that matched no route together", async () => {
      const scope = await runHook({ url: "/random-123" }, 429);

      expect(scope.setFingerprint).toHaveBeenCalledWith([
        "http-response",
        "429",
        "GET",
        "unmatched",
      ]);
    });

    // Triage drops heartbeat issues by the marker in the issue title, and the
    // captured path no longer carries the `?rt=` query.
    it("keeps the daily heartbeat in its own issue, marked in the title", async () => {
      const scope = await runHook({ id: "mbe-round-trip-20261231-abc" }, 429);

      expect(mockCaptureMessage).toHaveBeenCalledWith(
        "HTTP 429: GET /api/v1/test (mbe-round-trip)"
      );
      expect(scope.setFingerprint).toHaveBeenCalledWith([
        "http-response",
        "429",
        "GET",
        "unmatched",
        "mbe-round-trip",
      ]);
    });

    it("captures 5xx as message when not already captured by error handler", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const fakeScope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

      const request = buildFakeRequest({ method: "GET", url: "/api/v1/fail" });
      const reply = buildFakeReply(503);

      await hook(request, reply);

      expect(mockWithScope).toHaveBeenCalled();
      expect(mockCaptureMessage).toHaveBeenCalledWith("HTTP 503: GET /api/v1/fail");
      expect(fakeScope.setLevel).toHaveBeenCalledWith("error");
    });

    it("does NOT double-capture 5xx when __sentryErrorCaptured is true", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const request = buildFakeRequest();
      const reply = { ...buildFakeReply(500), __sentryErrorCaptured: true };

      await hook(request, reply);

      expect(mockCaptureMessage).not.toHaveBeenCalled();
    });

    it("captures notable 4xx (409) as warning", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const fakeScope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

      const request = buildFakeRequest({ method: "POST", url: "/api/v1/bookings" });
      const reply = buildFakeReply(409);

      await hook(request, reply);

      expect(mockCaptureMessage).toHaveBeenCalledWith("HTTP 409: POST /api/v1/bookings");
      expect(fakeScope.setLevel).toHaveBeenCalledWith("warning");
    });

    it("captures notable 4xx (422) as warning", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const fakeScope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

      const request = buildFakeRequest({ url: "/api/v1/validate" });
      const reply = buildFakeReply(422);

      await hook(request, reply);

      expect(fakeScope.setLevel).toHaveBeenCalledWith("warning");
    });

    it("captures notable 4xx (429) as warning", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const fakeScope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

      const request = buildFakeRequest({ url: "/api/v1/rate" });
      const reply = buildFakeReply(429);

      await hook(request, reply);

      expect(fakeScope.setLevel).toHaveBeenCalledWith("warning");
    });

    it.each([503, 409, 422, 429])(
      "never sends the query string (capability token) to Sentry for a %i",
      async (status) => {
        const fakeFastify = await setupPlugin("https://key@sentry.io/123");
        const hook = fakeFastify.getHook("onResponse")[0];
        if (!hook) throw new Error("expected an onResponse hook");

        const fakeScope = {
          setTag: vi.fn(),
          setUser: vi.fn(),
          setLevel: vi.fn(),
          setFingerprint: vi.fn(),
        };
        mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

        const token = "cmVzZXJ2YXRpb246YWJjOmd1ZXN0QGV4YW1wbGUuY29tOjE3MDAwMDAwMDA6ZGVhZGJlZWY";
        const request = buildFakeRequest({
          method: "GET",
          url: `/public/reservations/manage?token=${token}#frag`,
        });

        await hook(request, buildFakeReply(status));

        expect(mockCaptureMessage).toHaveBeenCalledWith(
          `HTTP ${status}: GET /public/reservations/manage`
        );
        expect(fakeScope.setTag).toHaveBeenCalledWith("url", "/public/reservations/manage");
        const sent = JSON.stringify([fakeScope.setTag.mock.calls, mockCaptureMessage.mock.calls]);
        expect(sent).not.toContain(token);
        expect(sent).not.toContain("token=");
      }
    );

    it("does NOT capture expected 4xx errors (400, 401, 403, 404)", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      for (const code of [400, 401, 403, 404]) {
        mockWithScope.mockClear();
        mockCaptureMessage.mockClear();

        const request = buildFakeRequest();
        const reply = buildFakeReply(code);

        await hook(request, reply);
        expect(mockCaptureMessage).not.toHaveBeenCalled();
      }
    });

    it("does NOT capture 503 on /ready as an error (expected not-ready state)", async () => {
      // GET /ready legitimately returns 503 while a dependency check (DB, JWKS)
      // is transiently failing or the service is still starting -- that's the
      // whole point of the endpoint (@mbe/service-bootstrap's readiness-routes.ts),
      // not an application error. Sentry issue 7708625103: reservations-api
      // logged "HTTP 503: GET /ready" as a Sentry error with 0 affected users,
      // i.e. every legitimate readiness-not-ready response was being reported
      // as if it were a bug.
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const fakeScope = {
        setTag: vi.fn(),
        setUser: vi.fn(),
        setLevel: vi.fn(),
        setFingerprint: vi.fn(),
      };
      mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

      const request = buildFakeRequest({ method: "GET", url: "/ready" });
      const reply = buildFakeReply(503);

      await hook(request, reply);

      expect(mockCaptureMessage).not.toHaveBeenCalled();
    });

    it("does NOT capture 2xx responses", async () => {
      const fakeFastify = await setupPlugin("https://key@sentry.io/123");
      const onResponseHooks = fakeFastify.getHook("onResponse");
      const hook = onResponseHooks[0];
      if (!hook) throw new Error("expected an onResponse hook");

      const request = buildFakeRequest();
      const reply = buildFakeReply(200);

      await hook(request, reply);

      expect(mockCaptureMessage).not.toHaveBeenCalled();
    });
  });
});

describe("captureHandledError", () => {
  it("captures the error with every context entry as a tag", () => {
    const fakeScope = { setTag: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));
    const error = new Error("smtp down");

    captureHandledError(error, { transition: "modified", port: "messaging" });

    expect(fakeScope.setTag).toHaveBeenCalledWith("transition", "modified");
    expect(fakeScope.setTag).toHaveBeenCalledWith("port", "messaging");
    expect(mockCaptureException).toHaveBeenCalledWith(error);
  });
});

describe("captureUserFeedback", () => {
  it("sends a Sentry user feedback event with the tags on its scope", () => {
    const fakeScope = { setTag: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

    captureUserFeedback({
      message: "The timeline froze",
      email: "a@example.com",
      tags: { feedbackType: "bug", route: "/timeline" },
    });

    expect(fakeScope.setTag).toHaveBeenCalledWith("feedbackType", "bug");
    expect(fakeScope.setTag).toHaveBeenCalledWith("route", "/timeline");
    expect(mockCaptureFeedback).toHaveBeenCalledWith({
      message: "The timeline froze",
      email: "a@example.com",
    });
  });

  it("omits the email when none was given", () => {
    mockWithScope.mockImplementation((fn: (scope: { setTag: () => void }) => void) =>
      fn({ setTag: vi.fn() })
    );

    captureUserFeedback({ message: "No contact given", tags: {} });

    expect(mockCaptureFeedback).toHaveBeenCalledWith({ message: "No contact given" });
  });

  // Feedback events (type "feedback") skip beforeSend in @sentry/core, so the
  // shared redaction policy must run before captureFeedback is called.
  it("redacts secret-shaped message and tag values before sending", () => {
    const fakeScope = { setTag: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

    captureUserFeedback({
      message: "Checkout shows sk_live_abcdefgh1 on screen",
      tags: { route: "/pay?t=sk_live_abcdefgh1" },
    });

    expect(mockCaptureFeedback).toHaveBeenCalledWith({ message: "[redacted]" });
    expect(fakeScope.setTag).toHaveBeenCalledWith("route", "[redacted]");
  });
});

describe("isSentryActive", () => {
  it("is true only when a Sentry client exists", () => {
    mockGetClient.mockReturnValue(undefined);
    expect(isSentryActive()).toBe(false);
    mockGetClient.mockReturnValue({ getDsn: () => undefined });
    expect(isSentryActive()).toBe(true);
  });
});
