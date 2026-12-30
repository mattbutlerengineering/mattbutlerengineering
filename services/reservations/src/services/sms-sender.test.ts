import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSmsSender } from "./sms-sender.js";

const RequestClient = createRequire(import.meta.url)("twilio/lib/base/RequestClient");

/** A job's lease (`postgres-job-worker.ts`): past it, a second server may run the same job. */
const JOB_LEASE_MS = 60_000;

describe("createSmsSender", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const stubTwilio = () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "AC00000000000000000000000000000000");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15550001111");
    return vi.spyOn(RequestClient.prototype, "request");
  };
  const text = { to: "+15557654321", body: "Closed tonight" };

  it("limits a try well inside a job's lease (#14849)", async () => {
    const request = stubTwilio().mockResolvedValue({
      statusCode: 201,
      body: { sid: "SM1", status: "queued" },
    });

    await createSmsSender()?.sendClosureNotice(text);

    expect(request).toHaveBeenCalledTimes(1);
    const { defaultTimeout } = request.mock.contexts[0] as { defaultTimeout: number };
    expect(defaultTimeout).toBeLessThanOrEqual(JOB_LEASE_MS / 2);
  });

  it("does not text again when Twilio may already have the first one (#14849)", async () => {
    const stalled = Object.assign(new Error("timeout of 30000ms exceeded"), {
      code: "ECONNABORTED",
    });
    const request = stubTwilio().mockRejectedValue(stalled);

    await expect(createSmsSender()?.sendClosureNotice(text)).rejects.toBe(stalled);

    expect(request).toHaveBeenCalledTimes(1);
  });
});
