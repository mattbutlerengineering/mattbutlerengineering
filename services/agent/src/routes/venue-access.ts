// eslint-disable-next-line no-restricted-imports -- reads the venue as the caller, to prove they can access it
import { createApiClient } from "@mbe/api-client";

const LOCAL_API_ORIGIN = "http://localhost:3000";

/**
 * The origin the agent's api-client calls. api-client paths are absolute
 * (`/api/v1/...`) but prod's API_BASE_URL carries an `/api` suffix, so using it
 * verbatim requested `/api/api/v1/...` and every tool call 404'd. Same rule as
 * service-bootstrap's Swagger server URL: only the origin is used.
 */
export function agentApiOrigin(apiBaseUrl: string | undefined): string {
  if (!apiBaseUrl) return LOCAL_API_ORIGIN;
  try {
    return new URL(apiBaseUrl).origin;
  } catch {
    return LOCAL_API_ORIGIN;
  }
}

/**
 * Verifies live venue membership by reading the venue with the caller's token.
 * Fails closed to `false` on missing token or any upstream error.
 */
export async function readsVenue(token: string | null, id: string): Promise<boolean> {
  if (!token) return false;
  const api = createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
  });
  try {
    await api.venues.get(id);
    return true;
  } catch {
    return false;
  }
}
