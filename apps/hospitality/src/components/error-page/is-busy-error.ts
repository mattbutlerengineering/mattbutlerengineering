import { ApiClientError } from "@mbe/api-client";

/** A 408 or 429: the request was fine, the server was not ready for it. Trying again can work. */
export function isBusyError(error: unknown): boolean {
  return error instanceof ApiClientError && (error.statusCode === 408 || error.statusCode === 429);
}
