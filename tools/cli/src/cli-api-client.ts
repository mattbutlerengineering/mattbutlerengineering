import { ApiClient } from "@mbe/api-client";
import { getApiUrl, getAccessToken } from "./config.js";

const AGENT_API_URL = process.env.AGENT_API_URL ?? "http://localhost:3003";

/**
 * Creates an ApiClient configured for the main MBE API.
 * Injects Bearer token from CLI config when available.
 */
export function createCliApiClient(): ApiClient {
  return new ApiClient({
    baseUrl: getApiUrl(),
    getAccessToken: () => getAccessToken() ?? null,
    maxRetries: 0,
  });
}

/**
 * Creates an ApiClient configured for the local agent API service.
 * Every session route there requires the same Bearer token as the main API.
 */
export function createAgentApiClient(): ApiClient {
  return new ApiClient({
    baseUrl: AGENT_API_URL,
    getAccessToken: () => getAccessToken() ?? null,
    maxRetries: 0,
  });
}

/** Opens a session's event stream, which ApiClient cannot read as it is SSE. */
export function fetchAgentEventStream(sessionId: string): Promise<Response> {
  const token = getAccessToken();
  return fetch(`${AGENT_API_URL}/v1/sessions/${sessionId}/events`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}
