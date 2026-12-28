import { ApiClientError } from "@mbe/api-client";

/** The error the client throws for a 404; its message carries the path, which no guest may see. */
export function notFoundError(path = "/public/v1/venues/grand"): ApiClientError {
  return new ApiClientError(
    { type: "about:blank", title: "Not Found", status: 404, detail: `No ${path}` },
    "GET",
    path
  );
}

/** What `fetch` throws when the connection drops. */
export const connectionLost = (): TypeError => new TypeError("Failed to fetch");
