import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock config before importing the module under test
vi.mock("../config.js", () => ({
  getApiUrl: vi.fn(() => "http://localhost:3001"),
  getAccessToken: vi.fn(() => undefined),
}));

// Mock @mbe/api-client to capture how ApiClient is constructed
vi.mock("@mbe/api-client", () => ({
  ApiClient: vi.fn().mockImplementation(() => ({
    request: vi.fn(),
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    getOne: vi.fn(),
    postOne: vi.fn(),
    patchOne: vi.fn(),
  })),
}));

import { getApiUrl, getAccessToken } from "../config.js";
import { ApiClient } from "@mbe/api-client";
import {
  createCliApiClient,
  createAgentApiClient,
  fetchAgentEventStream,
} from "../cli-api-client.js";

const mockGetApiUrl = vi.mocked(getApiUrl);
const mockGetAccessToken = vi.mocked(getAccessToken);
const MockApiClient = vi.mocked(ApiClient);

describe("createCliApiClient", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetApiUrl.mockReturnValue("http://localhost:3001");
    mockGetAccessToken.mockReturnValue(undefined);
    MockApiClient.mockClear();
  });

  it("creates ApiClient with base URL from config", () => {
    mockGetApiUrl.mockReturnValue("https://api.example.com");

    createCliApiClient();

    expect(MockApiClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://api.example.com" })
    );
  });

  it("passes getAccessToken callback that reads from config", async () => {
    mockGetAccessToken.mockReturnValue("test-token");

    createCliApiClient();

    const [firstCall] = MockApiClient.mock.calls;
    if (!firstCall) throw new Error("expected ApiClient to have been constructed");
    const [config] = firstCall;
    const token = await config.getAccessToken?.();
    expect(token).toBe("test-token");
  });

  it("passes getAccessToken callback that returns null when no token", async () => {
    mockGetAccessToken.mockReturnValue(undefined);

    createCliApiClient();

    const [firstCall] = MockApiClient.mock.calls;
    if (!firstCall) throw new Error("expected ApiClient to have been constructed");
    const [config] = firstCall;
    const token = await config.getAccessToken?.();
    expect(token).toBeNull();
  });

  it("disables retries (maxRetries: 0) for CLI use", () => {
    createCliApiClient();

    expect(MockApiClient).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 0 }));
  });
});

describe("createAgentApiClient", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    MockApiClient.mockClear();
    delete process.env.AGENT_API_URL;
  });

  it("creates ApiClient with agent API URL from env", () => {
    process.env.AGENT_API_URL = "http://localhost:3003";

    createAgentApiClient();

    expect(MockApiClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "http://localhost:3003" })
    );
  });

  it("defaults to http://localhost:3003 when env is not set", () => {
    createAgentApiClient();

    expect(MockApiClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "http://localhost:3003" })
    );
  });

  it("sends the login token, which every agent session route requires", async () => {
    mockGetAccessToken.mockReturnValue("test-token");

    createAgentApiClient();

    const [firstCall] = MockApiClient.mock.calls;
    if (!firstCall) throw new Error("expected ApiClient to have been constructed");
    const [config] = firstCall;
    expect(await config.getAccessToken?.()).toBe("test-token");
  });

  it("disables retries (maxRetries: 0) for CLI use", () => {
    createAgentApiClient();

    expect(MockApiClient).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 0 }));
  });
});

describe("fetchAgentEventStream", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the login token with the event-stream request", async () => {
    mockGetAccessToken.mockReturnValue("test-token");

    await fetchAgentEventStream("session-1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3003/v1/sessions/session-1/events", {
      headers: { Authorization: "Bearer test-token" },
    });
  });

  it("sends no authorization header when logged out", async () => {
    mockGetAccessToken.mockReturnValue(undefined);

    await fetchAgentEventStream("session-1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3003/v1/sessions/session-1/events", {
      headers: {},
    });
  });
});

describe("agent service requests", () => {
  it("are built only in cli-api-client.ts, so none can skip the token", () => {
    const srcDir = fileURLToPath(new URL("..", import.meta.url));
    const offenders = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
      .filter((file) => file !== "cli-api-client.ts")
      .filter((file) => readFileSync(join(srcDir, file), "utf8").includes("AGENT_API_URL"));

    expect(offenders).toEqual([]);
  });
});
