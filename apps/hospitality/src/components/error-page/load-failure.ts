import { ApiClientError } from "@mbe/api-client";
import { isBusyError } from "./is-busy-error.js";

/**
 * A load that failed for now: a lost connection, a 5xx, or a server too busy to answer. Any other
 * 4xx is an answer about the thing itself (it does not exist, or the link is wrong) and stays so.
 */
export function mayLoadLater(error: unknown): boolean {
  if (!error) return false;
  return !(error instanceof ApiClientError) || error.statusCode >= 500 || isBusyError(error);
}
