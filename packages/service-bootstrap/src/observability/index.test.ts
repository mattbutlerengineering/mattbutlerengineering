import { describe, expect, it } from "vitest";
import * as observability from "./index.js";

describe("observability internal barrel", () => {
  it("does not re-export initTelemetry so createServiceApp stays free of OTel SDK imports", () => {
    expect("initTelemetry" in observability).toBe(false);
    expect(typeof observability.createRequestIdMiddleware).toBe("function");
    expect(typeof observability.createRateLimitMonitor).toBe("function");
    expect(typeof observability.buildJwksUrl).toBe("function");
  });
});
