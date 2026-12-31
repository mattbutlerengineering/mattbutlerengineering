import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  mockSentryInit,
  mockSetTag,
  mockWithScope,
  mockCaptureException,
  mockCaptureMessage,
  mockAddBreadcrumb,
} = vi.hoisted(() => ({
  mockSentryInit: vi.fn(),
  mockSetTag: vi.fn(),
  mockWithScope: vi.fn(),
  mockCaptureException: vi.fn().mockReturnValue("event-id"),
  mockCaptureMessage: vi.fn().mockReturnValue("msg-id"),
  mockAddBreadcrumb: vi.fn(),
}));

vi.mock("@sentry/react", () => ({
  init: mockSentryInit,
  setTag: mockSetTag,
  withScope: mockWithScope,
  captureException: mockCaptureException,
  captureMessage: mockCaptureMessage,
  addBreadcrumb: mockAddBreadcrumb,
}));

import { initSentry, handleErrorBoundary, reportApiError, reportHandledError } from "./react.js";

describe("initSentry (react)", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    savedEnv.NODE_ENV = process.env.NODE_ENV;
    savedEnv.SENTRY_ENVIRONMENT = process.env.SENTRY_ENVIRONMENT;
    savedEnv.SENTRY_RELEASE = process.env.SENTRY_RELEASE;
    delete process.env.NODE_ENV;
    delete process.env.SENTRY_ENVIRONMENT;
    delete process.env.SENTRY_RELEASE;
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it("does NOT call Sentry.init when DSN is empty string", () => {
    initSentry({ appName: "my-app", dsn: "" });
    expect(mockSentryInit).not.toHaveBeenCalled();
  });

  it("does NOT call Sentry.init in a browser-automation session (navigator.webdriver)", () => {
    vi.stubGlobal("navigator", { webdriver: true });
    try {
      initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
      expect(mockSentryInit).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still calls Sentry.init in a normal browser (navigator.webdriver false)", () => {
    vi.stubGlobal("navigator", { webdriver: false });
    try {
      initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
      expect(mockSentryInit).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does NOT call Sentry.init when the browser build mode is development (#15440)", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456", environment: "development" });
    expect(mockSentryInit).not.toHaveBeenCalled();
  });

  it("calls Sentry.init when DSN is provided", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit).toHaveBeenCalledTimes(1);
  });

  it("passes dsn to Sentry.init", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].dsn).toBe("https://key@sentry.io/456");
  });

  it("passes environment from NODE_ENV to Sentry.init", () => {
    process.env.NODE_ENV = "production";
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].environment).toBe("production");
  });

  it("defaults environment to 'development' when NODE_ENV not set", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].environment).toBe("development");
  });

  it("sets replaysSessionSampleRate to 0", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].replaysSessionSampleRate).toBe(0);
  });

  it("sets replaysOnErrorSampleRate to 0", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].replaysOnErrorSampleRate).toBe(0);
  });

  it("passes empty integrations array", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].integrations).toEqual([]);
  });

  it("redacts credentials from events before they leave the browser", () => {
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });

    const beforeSend = mockSentryInit.mock.calls[0]?.[0]?.beforeSend;
    expect(beforeSend).toBeTypeOf("function");

    const event = {
      request: {
        url: "https://hospitality.example.com/reservations?venueId=v_123",
        headers: { authorization: "Bearer abc.def.ghi", "x-request-id": "req_1" },
      },
    };

    const sent = beforeSend(event) as typeof event;

    expect(sent.request.headers.authorization).toBe("[redacted]");
    expect(sent.request.headers["x-request-id"]).toBe("req_1");
    expect(sent.request.url).toBe("https://hospitality.example.com/reservations?venueId=v_123");
  });

  it("calls Sentry.setTag with app name after init", () => {
    initSentry({ appName: "hospitality", dsn: "https://key@sentry.io/456" });
    expect(mockSetTag).toHaveBeenCalledWith("app", "hospitality");
  });

  it("does NOT call setTag when DSN is empty (init skipped)", () => {
    initSentry({ appName: "hospitality", dsn: "" });
    expect(mockSetTag).not.toHaveBeenCalled();
  });

  it("uses SENTRY_ENVIRONMENT when set", () => {
    process.env.SENTRY_ENVIRONMENT = "staging";
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].environment).toBe("staging");
  });

  it("uses SENTRY_RELEASE when set", () => {
    process.env.SENTRY_RELEASE = "v2.0.0";
    initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
    expect(mockSentryInit.mock.calls[0]?.[0].release).toBe("v2.0.0");
  });

  describe("in a browser bundle (no process.env values)", () => {
    const savedVersion = process.env.npm_package_version;

    beforeEach(() => {
      delete process.env.npm_package_version;
    });

    afterEach(() => {
      if (savedVersion === undefined) delete process.env.npm_package_version;
      else process.env.npm_package_version = savedVersion;
    });

    it("uses the caller-supplied environment", () => {
      initSentry({
        appName: "my-app",
        dsn: "https://key@sentry.io/456",
        environment: "production",
      });
      expect(mockSentryInit.mock.calls[0]?.[0].environment).toBe("production");
    });

    it("omits the release key so the SDK falls back to the plugin-injected SENTRY_RELEASE", () => {
      initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
      const arg = mockSentryInit.mock.calls[0]?.[0];
      expect(Object.hasOwn(arg, "release")).toBe(false);
    });

    it("still passes release through when SENTRY_RELEASE is set", () => {
      process.env.SENTRY_RELEASE = "abc123";
      initSentry({ appName: "my-app", dsn: "https://key@sentry.io/456" });
      expect(mockSentryInit.mock.calls[0]?.[0].release).toBe("abc123");
    });
  });
});

describe("handleErrorBoundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls Sentry.withScope", () => {
    const error = new Error("React render failed");
    const errorInfo = { componentStack: "\n    at MyComponent" };

    handleErrorBoundary(error, errorInfo);

    expect(mockWithScope).toHaveBeenCalledTimes(1);
  });

  it("sets componentStack as extra and captures exception", () => {
    const error = new Error("Crash");
    const errorInfo = { componentStack: "\n    at App\n    at ErrorBoundary" };

    const fakeScope = {
      setExtra: vi.fn(),
    };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

    handleErrorBoundary(error, errorInfo);

    expect(fakeScope.setExtra).toHaveBeenCalledWith(
      "componentStack",
      "\n    at App\n    at ErrorBoundary"
    );
    expect(mockCaptureException).toHaveBeenCalledWith(error);
  });

  it("captures the original error object", () => {
    const error = new TypeError("Cannot read property 'foo' of undefined");
    const errorInfo = { componentStack: "\n    at Widget" };

    const fakeScope = { setExtra: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

    handleErrorBoundary(error, errorInfo);

    expect(mockCaptureException).toHaveBeenCalledWith(error);
  });

  it("works with null componentStack", () => {
    const error = new Error("Crash");
    const errorInfo = { componentStack: null as unknown as string };

    const fakeScope = { setExtra: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));

    expect(() => handleErrorBoundary(error, errorInfo)).not.toThrow();
  });
});

describe("reportApiError", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeError(overrides: {
    statusCode: number;
    method?: string;
    path?: string;
    message?: string;
  }) {
    return {
      statusCode: overrides.statusCode,
      method: overrides.method ?? "GET",
      path: overrides.path ?? "/api/v1/test",
      message: overrides.message ?? "Error",
    };
  }

  it("accepts a plain structural object without any cast", () => {
    // This test verifies reportApiError uses a structural type, not ApiClientError.
    // No 'as never' or import from @mbe/api-client should be needed.
    const error: { statusCode: number; message: string; method?: string; path?: string } = {
      statusCode: 404,
      message: "Not Found",
      method: "GET",
      path: "/api/v1/test",
    };

    // Should compile and run without error
    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledTimes(1);
  });

  it("calls captureException for 5xx server errors", () => {
    const error = makeError({
      statusCode: 500,
      method: "POST",
      path: "/api/v1/reservations",
      message: "Internal Server Error",
    });

    reportApiError(error);

    expect(mockCaptureException).toHaveBeenCalledWith(error);
    expect(mockCaptureMessage).not.toHaveBeenCalled();
  });

  it("calls captureException for 502 server errors", () => {
    const error = makeError({ statusCode: 502, message: "Bad Gateway" });

    reportApiError(error);

    expect(mockCaptureException).toHaveBeenCalledWith(error);
  });

  it("calls captureMessage with warning for 401 errors", () => {
    const error = makeError({
      statusCode: 401,
      method: "GET",
      path: "/api/v1/users/me",
      message: "Unauthorized",
    });

    reportApiError(error);

    expect(mockCaptureMessage).toHaveBeenCalledWith("Unauthorized", "warning");
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it("calls captureMessage with warning for 403 errors", () => {
    const error = makeError({
      statusCode: 403,
      method: "DELETE",
      path: "/api/v1/venues/v1",
      message: "Forbidden",
    });

    reportApiError(error);

    expect(mockCaptureMessage).toHaveBeenCalledWith("Forbidden", "warning");
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it("does not call captureException or captureMessage for other 4xx errors", () => {
    const error = makeError({
      statusCode: 404,
      method: "GET",
      path: "/api/v1/venues/missing",
      message: "Not Found",
    });

    reportApiError(error);

    expect(mockCaptureException).not.toHaveBeenCalled();
    expect(mockCaptureMessage).not.toHaveBeenCalled();
  });

  it("always adds a breadcrumb with category api", () => {
    const error = makeError({
      statusCode: 404,
      method: "GET",
      path: "/api/v1/venues/missing",
    });

    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "api",
        message: "GET /api/v1/venues/missing → 404",
        data: expect.objectContaining({
          statusCode: 404,
          method: "GET",
          path: "/api/v1/venues/missing",
        }),
      })
    );
  });

  it("uses error level in breadcrumb for 5xx", () => {
    const error = makeError({ statusCode: 503 });

    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ level: "error" }));
  });

  it("uses warning level in breadcrumb for 4xx", () => {
    const error = makeError({ statusCode: 422 });

    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ level: "warning" }));
  });

  it("uses warning level in breadcrumb for 401", () => {
    const error = makeError({ statusCode: 401 });

    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ level: "warning" }));
  });
  describe("response-schema validation errors (no statusCode)", () => {
    const makeValidationError = () =>
      Object.assign(new Error("GET /venues failed validation: bad"), {
        name: "ApiValidationError" as const,
        method: "GET",
        path: "/venues",
        error: { issues: [{ path: ["id"], message: "Required", code: "invalid_type" }] },
      });

    it("captures the exception once with method, path and zod issues", () => {
      const scope = { setContext: vi.fn(), setTag: vi.fn() };
      mockWithScope.mockImplementation((cb: (s: typeof scope) => void) => cb(scope));
      const error = makeValidationError();

      reportApiError(error);

      expect(mockCaptureException).toHaveBeenCalledTimes(1);
      expect(mockCaptureException).toHaveBeenCalledWith(error);
      expect(scope.setContext).toHaveBeenCalledWith("apiValidation", {
        method: "GET",
        path: "/venues",
        issues: error.error.issues,
      });
    });

    it("strips query strings and fragments from path in apiValidation context so capability tokens never reach Sentry", () => {
      const scope = { setContext: vi.fn(), setTag: vi.fn() };
      mockWithScope.mockImplementation((cb: (s: typeof scope) => void) => cb(scope));
      const token = "example-token-waitlist-123";
      const error = Object.assign(new Error("Validation failed"), {
        name: "ApiValidationError" as const,
        method: "GET",
        path: `/public/v1/venues/oak/waitlist/status?token=${token}#frag`,
        error: { issues: [{ path: ["id"], message: "Required", code: "invalid_type" }] },
      });

      reportApiError(error);

      expect(scope.setContext).toHaveBeenCalledWith("apiValidation", {
        method: "GET",
        path: "/public/v1/venues/oak/waitlist/status",
        issues: error.error.issues,
      });
      const sent = JSON.stringify(scope.setContext.mock.calls);
      expect(sent).not.toContain(token);
      expect(sent).not.toContain("token=");
    });

    it("leaves path undefined in apiValidation context when error.path is omitted", () => {
      const scope = { setContext: vi.fn(), setTag: vi.fn() };
      mockWithScope.mockImplementation((cb: (s: typeof scope) => void) => cb(scope));
      const error = Object.assign(new Error("Validation failed"), {
        name: "ApiValidationError" as const,
        method: "GET",
        error: { issues: [{ path: ["id"], message: "Required", code: "invalid_type" }] },
      });

      expect(() => reportApiError(error)).not.toThrow();
      expect(scope.setContext).toHaveBeenCalledWith("apiValidation", {
        method: "GET",
        path: undefined,
        issues: error.error.issues,
      });
    });
  });

  it("strips query strings and fragments from path in breadcrumbs so capability tokens never reach Sentry", () => {
    const token = "example-token-manage-456";
    const error = makeError({
      statusCode: 500,
      method: "GET",
      path: `/public/v1/reservations/manage?token=${token}#frag`,
      message: "Internal Server Error",
    });

    reportApiError(error);

    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "api",
        message: "GET /public/v1/reservations/manage → 500",
        data: expect.objectContaining({
          statusCode: 500,
          method: "GET",
          path: "/public/v1/reservations/manage",
        }),
      })
    );
    const sent = JSON.stringify(mockAddBreadcrumb.mock.calls);
    expect(sent).not.toContain(token);
    expect(sent).not.toContain("token=");
  });

  it("handles undefined error.path in breadcrumbs without throwing", () => {
    const error: { statusCode: number; message: string; method?: string; path?: string } = {
      statusCode: 404,
      method: "GET",
      message: "Not Found",
    };

    expect(() => reportApiError(error)).not.toThrow();
    expect(mockAddBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          statusCode: 404,
          method: "GET",
          path: undefined,
        }),
      })
    );
  });
});

describe("reportHandledError", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("captures the error tagged with the feature that degraded", () => {
    const fakeScope = { setTag: vi.fn() };
    mockWithScope.mockImplementation((fn: (scope: typeof fakeScope) => void) => fn(fakeScope));
    const error = new TypeError("Failed to fetch");

    reportHandledError(error, "venue-policy");

    expect(fakeScope.setTag).toHaveBeenCalledWith("degraded", "venue-policy");
    expect(mockCaptureException).toHaveBeenCalledWith(error);
  });
});
