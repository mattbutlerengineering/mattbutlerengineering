import { describe, it, expect, vi } from "vitest";
import edgeRouter from "./edge-router.js";
import { SECURITY_TXT_PATH } from "./security-txt.js";

function createEnv() {
  const binding = () => ({ fetch: vi.fn(async () => new Response("<html></html>")) });
  return {
    MARKETING: binding(),
    HOSPITALITY: binding(),
    HEALTH_STATE: { get: vi.fn(async () => null) },
    ANALYTICS: { writeDataPoint: vi.fn() },
  };
}

describe("Edge Router — security.txt (RFC 9116)", () => {
  it.each(["mattbutlerengineering.com", "eat-sheet.com"])("serves it on %s", async (host) => {
    const env = createEnv();
    const response = await edgeRouter.fetch(
      new Request(`https://${host}${SECURITY_TXT_PATH}`),
      env
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(body).toMatch(/^Contact: https:\/\/github\.com\/.+\/security\/advisories\/new$/m);
    expect(body).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
    expect(env.MARKETING.fetch).not.toHaveBeenCalled();
    expect(env.HOSPITALITY.fetch).not.toHaveBeenCalled();
  });
});
