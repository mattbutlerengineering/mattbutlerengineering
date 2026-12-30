import { afterEach, describe, expect, it, vi } from "vitest";
import { Resend } from "resend";
import { ProviderRejectedError } from "./provider-rejected-error.js";
import { ResendNotificationAdapter, type ResendClient } from "./resend-adapter.js";

/** A provider that takes the connection and never answers: only the caller's signal ends it. */
function stallFetch() {
  const fetchMock = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("an email the provider never answers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it(
    "fails after the time limit, as a send that may have gone out",
    { timeout: 2_000 },
    async () => {
      const fetchMock = stallFetch();
      const adapter = new ResendNotificationAdapter({
        resend: new Resend("re_test") as unknown as ResendClient,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: null,
        sendTimeoutMs: 20,
      });

      const failure = await adapter
        .sendClosureNotice({ to: "jane@example.com", subject: "Closed", html: "<p>Closed</p>" })
        .catch((error: unknown) => error);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(ProviderRejectedError);
    }
  );
});
