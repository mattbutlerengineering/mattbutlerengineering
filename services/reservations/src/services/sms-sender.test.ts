import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSmsSender } from "./sms-sender.js";

const RequestClient = createRequire(import.meta.url)("twilio/lib/base/RequestClient");

/** A job's lease (`postgres-job-worker.ts`): past it, a second server may run the same job. */
const JOB_LEASE_MS = 60_000;
const MAX_TRIES = 3;

describe("createSmsSender", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("limits each try so that every retry of a stalled text fits in a job's lease (#14849)", async () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "AC00000000000000000000000000000000");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15550001111");
    const request = vi
      .spyOn(RequestClient.prototype, "request")
      .mockResolvedValue({ statusCode: 201, body: { sid: "SM1", status: "queued" } });

    await createSmsSender()?.sendClosureNotice({ to: "+15557654321", body: "Closed tonight" });

    expect(request).toHaveBeenCalledTimes(1);
    const { defaultTimeout } = request.mock.contexts[0] as { defaultTimeout: number };
    expect(defaultTimeout * MAX_TRIES).toBeLessThan(JOB_LEASE_MS * 0.8);
  });
});
