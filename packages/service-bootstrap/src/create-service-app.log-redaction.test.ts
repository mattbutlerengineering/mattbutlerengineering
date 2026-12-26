import { describe, it, expect, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { createServiceApp, type ServiceAppConfig } from "./create-service-app.js";

const TOKEN = "sample-link-value";

const testConfig: ServiceAppConfig = {
  swagger: {
    title: "Test API",
    description: "Test API description",
    serverUrl: "http://localhost:9999",
  },
};

describe("createServiceApp — logged request URLs", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
  });

  it.each([
    [`/public/v1/feedback/${TOKEN}`, "/public/v1/feedback/[redacted]"],
    [`/public/v1/nothing-here?token=${TOKEN}`, "/public/v1/nothing-here"],
  ])("does not log the link token from %s when rate limited", async (url, endpoint) => {
    const lines: string[] = [];
    app = await createServiceApp(testConfig, {
      logger: { level: "warn", stream: { write: (line: string) => lines.push(line) } },
    });
    await app.ready();

    for (let i = 0; i < 101; i++) {
      await app.inject({ method: "GET", url });
    }

    const warning = lines.find((line) => line.includes("Rate limit exceeded"));
    expect(JSON.parse(warning ?? "{}")).toMatchObject({ endpoint });
    expect(lines.join("")).not.toContain(TOKEN);
  });
});
